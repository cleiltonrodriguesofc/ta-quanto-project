"""Read the front of a package without persisting the image."""
import base64
import binascii
import io
import re
import subprocess
from threading import Lock

from fastapi import APIRouter, Depends, HTTPException
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from app.core.infrastructure.auth.dependencies import get_current_user

router = APIRouter(prefix="/api/v1/products", tags=["products"])
_worker = Lock()


class Photo(BaseModel):
    image: str = Field(min_length=4, max_length=5_600_000)


def suggest(raw: str):
    lines = []
    size = ""
    for line in raw.splitlines():
        line = " ".join(line.split()).strip(" |-")
        if not line or len(line) > 75 or re.search(
            r"validade|lote|ingredientes|nutricional|fabricad|www\.|cnpj|contém|alérgicos|sódio|kcal|porção", line, re.I
        ):
            continue
        match = re.search(r"\b\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l)\b", line, re.I)
        if match and not size:
            size = match.group()
        if match:
            line = line.replace(match.group(), "").strip()
        if re.search(r"[^\W\d_]{3}", line) and line not in lines:
            lines.append(line)
    if not lines:
        return {"name": None, "brand": None}
    brand = next((s[6:].strip() for s in lines if s.lower().startswith("marca:")), None)
    parts = [s for s in lines if not s.lower().startswith("marca:")][:3]
    return {"name": " ".join(parts + [size]).strip()[:150] if parts else None, "brand": brand}


def recognize(encoded: str):
    try:
        data = base64.b64decode(encoded, validate=True)
        with Image.open(io.BytesIO(data), formats=["JPEG", "PNG"]) as im:
            if im.width * im.height > 16_000_000:
                raise ValueError()
            im.thumbnail((1400, 1400))
            buf = io.BytesIO()
            ImageOps.autocontrast(ImageOps.exif_transpose(im).convert("L")).save(buf, format="PNG")
    except (ValueError, binascii.Error, OSError, Image.DecompressionBombError):
        raise HTTPException(422, "Invalid or oversized photo") from None
    try:
        result = subprocess.run(["tesseract", "stdin", "stdout", "-l", "por", "--psm", "11"],
                                input=buf.getvalue(), capture_output=True, check=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        raise HTTPException(503, "OCR unavailable") from None
    return suggest(result.stdout.decode("utf-8", errors="replace"))


@router.post("/recognize")
def recognize_package(body: Photo, user=Depends(get_current_user)):
    if not _worker.acquire(blocking=False):
        raise HTTPException(429, "OCR busy")
    try:
        return recognize(body.image)
    finally:
        _worker.release()
