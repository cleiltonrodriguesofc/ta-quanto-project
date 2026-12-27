"""
Supermarkets router
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, StringConstraints, Field
from typing import Annotated
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, text, or_
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import SupermarketModel, OsmSupermarketSource
from app.core.application.regions import city_key, REGION_PATTERN, municipalities, official_municipality
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.database.models import UserModel
from app.core.application.gamification import award, lock_user
from datetime import datetime
from app.core.application import map_supermarkets as osm
from app.core.infrastructure.auth.rate_limit import limit_auth

router = APIRouter(prefix="/api/v1/supermarkets", tags=["supermarkets"])


class SupermarketOut(BaseModel):
    id: str
    name: str
    address: Optional[str]
    latitude: Optional[float]
    longitude: Optional[float]
    city_key: Optional[str] = None
    city_name: Optional[str] = None
    state_code: Optional[str] = None
    municipality_code: Optional[str] = None
    map_source: Optional[str] = None


class CreateSupermarketRequest(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    address: Optional[str] = Field(default=None, max_length=500)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    city_name: Optional[str] = Field(default=None, max_length=120)
    state_code: Optional[str] = Field(default=None, max_length=2)
    municipality_code: Optional[str] = Field(default=None, pattern=r'^\d{7}$')


@router.get("/municipalities")
async def list_municipalities(uf: str = Query(min_length=2, max_length=2)):
    return await municipalities(uf)


@router.get("/", response_model=list[SupermarketOut])
async def list_supermarkets(city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN), db: AsyncSession = Depends(get_db)):
    query = select(SupermarketModel)
    if city is not None:
        query = query.where(SupermarketModel.city_key == city)
    result = await db.execute(query.add_columns(OsmSupermarketSource.source_id).outerjoin(OsmSupermarketSource, OsmSupermarketSource.supermarket_id == SupermarketModel.id).order_by(SupermarketModel.name))
    return [_to_out(s, source) for s, source in result.all()]


@router.post("/", response_model=SupermarketOut, status_code=status.HTTP_201_CREATED)
async def create_supermarket(
    body: CreateSupermarketRequest,
    db: AsyncSession = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    official = await official_municipality(body.city_name or '', body.state_code or '', body.municipality_code) if body.municipality_code else None
    user = await lock_user(db, user.id)
    name = " ".join(body.name.split())
    address = " ".join((body.address or "").split())
    region = None
    if body.city_name or body.state_code:
        try:
            region = city_key(body.city_name or "", body.state_code or "")
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
    # Global transaction lock for this normalized entry, including different accounts.
    if db.get_bind().dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": "market-name:" + osm.normalized_name(name)})
    existing = (await db.execute(select(SupermarketModel).where(
        func.lower(func.trim(SupermarketModel.name)) == name.lower(),
        func.lower(func.trim(func.coalesce(SupermarketModel.address, ""))) == address.lower(),
        SupermarketModel.city_key == region).limit(1))).scalar_one_or_none()
    if existing:
        if official and not existing.municipality_code:
            existing.municipality_code = official['id']
            await db.commit()
            await db.refresh(existing)
        return _to_out(existing)
    supermarket = SupermarketModel(**{**body.model_dump(), "name": name, "address": address or None,
        "city_key": region, "city_name": body.city_name.strip() if region else None,
        "state_code": body.state_code.upper() if region else None, "municipality_code": official["id"] if official else None})
    db.add(supermarket)
    await db.flush()
    # Address-bearing unique records only; no reward for minimal or repeated entries.
    if len(address) >= 5:
        await award(db, user, "store:" + str(supermarket.id), "store", datetime.utcnow())
    await db.commit()
    await db.refresh(supermarket)
    return _to_out(supermarket)


def _to_out(s: SupermarketModel, source_id: str | None = None) -> SupermarketOut:
    return SupermarketOut(
        id=str(s.id),
        name=s.name,
        address=s.address,
        latitude=s.latitude,
        longitude=s.longitude,
        city_key=s.city_key, city_name=s.city_name, state_code=s.state_code, municipality_code=s.municipality_code, map_source=source_id,
    )

class MapImportRequest(BaseModel):
    city_name: str = Field(min_length=1, max_length=120)
    state_code: str = Field(min_length=2, max_length=2)
    municipality_code: Optional[str] = Field(default=None, pattern=r"^[0-9]{7}$")
    source_id: str = Field(pattern=r"^(node|way|relation):[0-9]{1,18}$")


async def _potential_duplicates(db, official):
    result = await db.execute(select(SupermarketModel).where(or_(
        SupermarketModel.city_key == official["key"], SupermarketModel.city_key.is_(None))))
    return {osm.normalized_name(m.name) for m in result.scalars()}


@router.get("/map/search")
async def map_search(request: Request, city_name: str = Query(min_length=1, max_length=120),
                     state_code: str = Query(min_length=2, max_length=2),
                     municipality_code: str | None = Query(None, pattern=r"^[0-9]{7}$"),
                     db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    limit_auth(request, "map-search", str(user.id), limit=12, window=900)
    official = await official_municipality(city_name, state_code, municipality_code)
    rows = await osm.discover(official["id"])
    names = await _potential_duplicates(db, official)
    ids = {source for source in (await db.execute(select(OsmSupermarketSource.source_id).where(
        OsmSupermarketSource.source_id.in_([r["source_id"] for r in rows])))).scalars()}
    return {"attribution": osm.ATTRIBUTION, "license_url": osm.LICENSE,
            "results": [{**r, "status": "registered" if r["source_id"] in ids else
                         "possible_duplicate" if osm.normalized_name(r["name"]) in names else "available"} for r in rows]}


@router.post("/map/import", response_model=SupermarketOut)
async def map_import(body: MapImportRequest, request: Request, db: AsyncSession = Depends(get_db),
                     user: UserModel = Depends(get_current_user)):
    limit_auth(request, "map-import", str(user.id), limit=25, window=900)
    official = await official_municipality(body.city_name, body.state_code, body.municipality_code)
    rows = await osm.discover(official["id"])
    row = next((r for r in rows if r["source_id"] == body.source_id), None)
    if row is None:
        raise HTTPException(404, "Estabelecimento não encontrado no mapa desta cidade.")
    await lock_user(db, user.id)
    if db.get_bind().dialect.name == "postgresql":
        for key in ("market-name:" + osm.normalized_name(row["name"]), "market-osm:" + body.source_id):
            await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": key})
    source = await db.get(OsmSupermarketSource, body.source_id)
    if source:
        existing = await db.get(SupermarketModel, source.supermarket_id)
        if existing and existing.city_key == official["key"]:
            return _to_out(existing, source.source_id)
        raise HTTPException(409, "Este estabelecimento já está vinculado a outro cadastro.")
    if osm.normalized_name(row["name"]) in await _potential_duplicates(db, official):
        raise HTTPException(409, "Possível duplicidade. Confira os supermercados já cadastrados com um administrador.")
    fields = {k: row[k] for k in ("name", "address", "latitude", "longitude")}
    market = SupermarketModel(**fields, city_key=official["key"], city_name=official["name"],
                             state_code=official["uf"], municipality_code=official["id"])
    db.add(market)
    await db.flush()
    db.add(OsmSupermarketSource(**fields, source_id=body.source_id, supermarket_id=market.id,
                                municipality_code=official["id"]))
    await db.commit()
    await db.refresh(market)
    return _to_out(market, body.source_id)


@router.get("/map/export")
async def map_export(municipality_code: str = Query(pattern=r"^[0-9]{7}$"),
                     after: str = Query("", max_length=32), db: AsyncSession = Depends(get_db)):
    # ODbL extract: never expose private account, contribution or price data.
    rows = (await db.execute(select(OsmSupermarketSource).where(
        OsmSupermarketSource.municipality_code == municipality_code,
        OsmSupermarketSource.source_id > after).order_by(OsmSupermarketSource.source_id).limit(501))).scalars().all()
    return {"attribution": osm.ATTRIBUTION, "license": "ODbL-1.0", "license_url": osm.LICENSE,
            "next_after": rows[499].source_id if len(rows) > 500 else None,
            "results": [{k: getattr(r, k) for k in ("source_id", "municipality_code", "name", "address", "latitude", "longitude")} for r in rows[:500]]}
