"""
Supermarkets router
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, StringConstraints, Field
from typing import Annotated
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, text
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import SupermarketModel
from app.core.application.regions import city_key, REGION_PATTERN, municipalities, official_municipality
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.database.models import UserModel
from app.core.application.gamification import award, lock_user
from datetime import datetime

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
    result = await db.execute(query.order_by(SupermarketModel.name))
    return [_to_out(s) for s in result.scalars().all()]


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
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": name.lower() + "|" + address.lower() + "|" + (region or "")})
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


def _to_out(s: SupermarketModel) -> SupermarketOut:
    return SupermarketOut(
        id=str(s.id),
        name=s.name,
        address=s.address,
        latitude=s.latitude,
        longitude=s.longitude,
        city_key=s.city_key, city_name=s.city_name, state_code=s.state_code, municipality_code=s.municipality_code,
    )