"""
Supermarkets router
"""
from typing import Optional
from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, StringConstraints, Field
from typing import Annotated
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, text
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import SupermarketModel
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


class CreateSupermarketRequest(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    address: Optional[str] = Field(default=None, max_length=500)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)


@router.get("/", response_model=list[SupermarketOut])
async def list_supermarkets(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(SupermarketModel).order_by(SupermarketModel.name))
    return [_to_out(s) for s in result.scalars().all()]


@router.post("/", response_model=SupermarketOut, status_code=status.HTTP_201_CREATED)
async def create_supermarket(
    body: CreateSupermarketRequest,
    db: AsyncSession = Depends(get_db),
    user: UserModel = Depends(get_current_user),
):
    user = await lock_user(db, user.id)
    name = " ".join(body.name.split())
    address = " ".join((body.address or "").split())
    # Global transaction lock for this normalized entry, including different accounts.
    if db.get_bind().dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": name.lower() + "|" + address.lower()})
    existing = (await db.execute(select(SupermarketModel).where(
        func.lower(func.trim(SupermarketModel.name)) == name.lower(),
        func.lower(func.trim(func.coalesce(SupermarketModel.address, ""))) == address.lower()).limit(1))).scalar_one_or_none()
    if existing:
        return _to_out(existing)
    supermarket = SupermarketModel(**{**body.model_dump(), "name": name, "address": address or None})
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
    )
