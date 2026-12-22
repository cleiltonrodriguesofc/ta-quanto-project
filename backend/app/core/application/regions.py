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
