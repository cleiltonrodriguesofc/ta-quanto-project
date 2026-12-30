"""Bounded JPEG re-encoding and server-only Supabase Storage upload."""
import asyncio
import base64
import binascii
import hashlib
import io
import logging
from urllib.parse import quote

import httpx
from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import settings

MAX_SOURCE_BYTES = 4_200_000
MAX_OUTPUT_BYTES = 1_000_000
MAX_SIDE = 1600
_photo_workers = asyncio.Semaphore(2)
logger = logging.getLogger('taquanto.product_photos')
_bucket_lock = asyncio.Lock()
_ready_bucket: tuple[str, str] | None = None


def compress_photo(encoded: str) -> bytes:
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > MAX_SOURCE_BYTES:
            raise ValueError()
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.width * image.height > 20_000_000:
                raise ValueError()
            photo = ImageOps.exif_transpose(image).convert("RGB")
            photo.thumbnail((MAX_SIDE, MAX_SIDE), Image.Resampling.LANCZOS)
            for quality in (88, 85, 82):
                output = io.BytesIO()
                # Re-encoding strips EXIF (including GPS) and avoids copying metadata.
                photo.save(output, format="JPEG", quality=quality, optimize=True)
                if output.tell() <= MAX_OUTPUT_BYTES:
                    return output.getvalue()
    except (ValueError, binascii.Error, OSError, UnidentifiedImageError, Image.DecompressionBombError):
        raise HTTPException(422, "Foto inválida ou muito grande") from None
    raise HTTPException(422, "Foto muito detalhada; tire outra foto do produto")


async def _ensure_public_photo_bucket(client: httpx.AsyncClient, base: str, bucket: str, key: str) -> None:
    """Provision only the dedicated configured bucket; never make an existing private bucket public."""
    global _ready_bucket
    identity = (base, bucket)
    if _ready_bucket == identity:
        return
    async with _bucket_lock:
        if _ready_bucket == identity:
            return
        headers = {"apikey": key}
        if not key.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {key}"
        url = base + "/storage/v1/bucket"
        response = await client.get(f"{url}/{quote(bucket, safe='')}", headers=headers)
        missing = response.status_code == 404
        if response.status_code == 400:
            try:
                missing = str(response.json().get("statusCode")) == "404"
            except ValueError:
                pass
        if missing:
            created = await client.post(url, headers=headers, json={
                "id": bucket, "name": bucket, "public": True,
                "file_size_limit": MAX_OUTPUT_BYTES, "allowed_mime_types": ["image/jpeg"],
            })
            if created.status_code != 409:
                created.raise_for_status()
            response = await client.get(f"{url}/{quote(bucket, safe='')}", headers=headers)
        response.raise_for_status()
        if response.json().get("public") is not True:
            logger.warning("Configured product photo bucket is not publicly readable")
            raise HTTPException(503, "O bucket de fotos precisa permitir leitura pública")
        _ready_bucket = identity


async def store_product_photo(encoded: str) -> str:
    key = (settings.supabase_secret_key or settings.supabase_service_role_key).strip()
    supabase_url = settings.supabase_url.strip().rstrip("/")
    if not supabase_url.startswith("https://") or not key:
        logger.warning('Product photo storage configuration missing')
        raise HTTPException(503, "Armazenamento de fotos ainda não configurado")
    async with _photo_workers:
        data = await asyncio.to_thread(compress_photo, encoded)
        # Content-addressed objects: retrying the same image does not create duplicates.
        digest = hashlib.sha256(data).hexdigest()
        bucket = quote(settings.supabase_product_photo_bucket, safe="")
        path = f"{digest[:2]}/{digest}.jpg"
        base = supabase_url + "/storage/v1/object"
        stage = "bucket"
        try:
            async with httpx.AsyncClient(timeout=15, follow_redirects=False) as client:
                await _ensure_public_photo_bucket(client, supabase_url, settings.supabase_product_photo_bucket, key)
                stage = "upload"
                headers = {
                    "apikey": key,
                    "Content-Type": "image/jpeg",
                    "Cache-Control": "max-age=31536000",
                    "x-upsert": "true",
                }
                if not key.startswith("sb_secret_"):
                    headers["Authorization"] = f"Bearer {key}"
                response = await client.post(f"{base}/{bucket}/{path}", content=data, headers=headers)
                response.raise_for_status()
                # Confirm that anonymous clients can actually render this object.
                public_url = f"{base}/public/{bucket}/{path}"
                stage = "public_read"
                public_response = await client.head(public_url)
                # Some gateways disallow HEAD even though anonymous GET works.
                # Verify the actual public read instead of leaving a valid upload pending.
                if not public_response.is_success:
                    public_response = await client.get(public_url, headers={"Range": "bytes=0-0"})
                public_response.raise_for_status()
        except httpx.HTTPError as exc:
            status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            logger.warning('Product photo upload failed at %s: %s', stage, status or type(exc).__name__)
            if stage == "public_read":
                raise HTTPException(503, "Não foi possível verificar a leitura pública da foto") from None
            if status in (401, 403):
                raise HTTPException(503, "Sem permissão para publicar fotos no armazenamento") from None
            raise HTTPException(503, "Não foi possível salvar a foto agora") from None
        return f"{base}/public/{bucket}/{path}"
