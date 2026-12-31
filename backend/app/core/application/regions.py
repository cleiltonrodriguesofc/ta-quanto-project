"""Municipality keys are accent-insensitive names scoped by Brazilian UF."""
import re
import unicodedata
from sqlalchemy import select, true
from app.core.infrastructure.database.models import PriceModel, SupermarketModel

STATES = set("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split())


def city_key(name: str, state: str) -> str:
    uf = state.strip().upper()
    normalized = unicodedata.normalize("NFKD", name.strip().lower())
    slug = re.sub(r"[^a-z0-9]+", "-", normalized.encode("ascii", "ignore").decode()).strip("-")
    if uf not in STATES or not slug or len(slug) > 120:
        raise ValueError("Informe uma cidade e UF válidas.")
    return f"{slug}:{uf}"


def price_region(region: str | None):
    # Never infer a municipality from user GPS or price text. Only verified store linkage.
    if region is None:
        return true()
    return PriceModel.supermarket_id.in_(select(SupermarketModel.id).where(SupermarketModel.city_key == region))


REGION_PATTERN = r"^[a-z0-9]+(?:-[a-z0-9]+)*:[A-Z]{2}$"

# Official municipality reference: cache only validated data; no user coordinates are sent.
import asyncio
import time
import logging
from datetime import datetime
from sqlalchemy.exc import SQLAlchemyError
from app.core.infrastructure.database.session import AsyncSessionLocal
from app.core.infrastructure.database.models import MunicipalityCacheModel
import httpx
from fastapi import HTTPException

_UF_NUMBERS = dict(zip("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(),
                       "12 27 16 13 29 23 53 32 52 21 51 50 31 15 25 41 26 22 33 24 43 11 14 42 35 28 17".split()))
_cache = {}
_locks = {uf: asyncio.Lock() for uf in STATES}
_TTL = 86400
_logger = logging.getLogger(__name__)


async def _read_persisted(uf):
    try:
        async with AsyncSessionLocal() as db:
            row = await db.get(MunicipalityCacheModel, uf)
            if row and row.rows:
                age = max(0, (datetime.utcnow() - row.fetched_at).total_seconds())
                return (time.monotonic() - age, row.rows)
    except SQLAlchemyError:
        _logger.warning("Municipality cache read unavailable for %s", uf)
    return None


async def _persist(uf, rows):
    try:
        async with AsyncSessionLocal() as db:
            await db.merge(MunicipalityCacheModel(uf=uf, rows=rows, fetched_at=datetime.utcnow()))
            await db.commit()
    except SQLAlchemyError:
        # An external API response is still usable if a cache write fails.
        _logger.warning("Municipality cache write unavailable for %s", uf)


async def municipalities(uf: str):
    uf = uf.strip().upper()
    if uf not in STATES:
        raise HTTPException(422, "UF inválida.")
    async with _locks[uf]:
        cached = _cache.get(uf)
        if not cached:
            cached = await _read_persisted(uf)
            if cached:
                _cache[uf] = cached
        if cached and time.monotonic() - cached[0] < _TTL:
            return cached[1]
        try:
            async with httpx.AsyncClient(timeout=8, follow_redirects=False) as client:
                response = await client.get(f"https://servicodados.ibge.gov.br/api/v1/localidades/estados/{_UF_NUMBERS[uf]}/municipios")
                response.raise_for_status()
                data = response.json()
            if not isinstance(data, list):
                raise ValueError("invalid municipality reference")
            rows = [{"id": str(row["id"]), "name": row["nome"], "uf": uf, "key": city_key(row["nome"], uf)}
                    for row in data if re.fullmatch(r"\d{7}", str(row["id"])) and str(row["id"]).startswith(_UF_NUMBERS[uf])]
            if not rows or len(rows) != len(data) or len({row["id"] for row in rows}) != len(rows):
                raise ValueError("invalid municipality reference")
            rows.sort(key=lambda row: row["key"])
            _cache[uf] = (time.monotonic(), rows)
            await _persist(uf, rows)
            return rows
        except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
            if cached:
                return cached[1]
            raise HTTPException(503, "Consulta de municípios do IBGE indisponível. Tente novamente.") from None

async def official_municipality(name: str, uf: str, code: str | None = None):
    try:
        key = city_key(name, uf)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    matches = [row for row in await municipalities(uf) if row["key"] == key and (code is None or row["id"] == code)]
    if len(matches) != 1:
        raise HTTPException(422, "Município não encontrado no IBGE. Confira cidade e UF.")
    return matches[0]
