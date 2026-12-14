"""
Prices router — GET /api/v1/prices, POST /api/v1/prices
"""
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import PriceModel, ProductModel, UserModel
from app.core.infrastructure.auth.dependencies import get_current_user

router = APIRouter(prefix="/api/v1/prices", tags=["prices"])


class PriceOut(BaseModel):
    id: str
    product_name: str
    barcode: Optional[str]
    price: float
    supermarket: str
    brand: Optional[str]
    image_url: Optional[str]
    user_id: Optional[str]
    created_at: str

    class Config:
        from_attributes = True


class RegisterPriceRequest(BaseModel):
    product_name: str
    barcode: str = Field(min_length=1, max_length=100)
    price: float = Field(gt=0, allow_inf_nan=False)
    supermarket: str = Field(min_length=1, max_length=255)
    brand: Optional[str] = Field(default=None, max_length=255)
    image_url: Optional[str] = None
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @field_validator("barcode", "supermarket")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value

    @field_validator("product_name", "brand")
    @classmethod
    def strip_optional_product_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip() or None


@router.get("/", response_model=list[PriceOut])
async def get_prices(
    limit: int = Query(50, le=200),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(PriceModel).order_by(desc(PriceModel.created_at)).limit(limit))
    return [_to_out(p) for p in result.scalars().all()]


@router.get("/barcode/{barcode}", response_model=list[PriceOut])
async def get_prices_by_barcode(barcode: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(PriceModel).where(PriceModel.barcode == barcode).order_by(desc(PriceModel.created_at))
    )
    return [_to_out(p) for p in result.scalars().all()]


@router.get("/user/{user_id}", response_model=list[PriceOut])
async def get_prices_by_user(user_id: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(PriceModel).where(PriceModel.user_id == user_id).order_by(desc(PriceModel.created_at))
    )
    return [_to_out(p) for p in result.scalars().all()]


@router.post("/", response_model=PriceOut, status_code=201)
async def register_price(
    body: RegisterPriceRequest,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    product_name = body.product_name.strip() if body.product_name else ""
    image_url = body.image_url
    brand = body.brand

    if not product_name and body.barcode:
        existing = await db.execute(
            select(PriceModel).where(
                PriceModel.barcode == body.barcode,
                PriceModel.product_name != "",
            ).limit(1)
        )
        prev = existing.scalar_one_or_none()
        if prev and prev.product_name.strip():
            product_name = prev.product_name.strip()
            image_url = image_url or prev.image_url
            brand = brand or prev.brand
        else:
            catalog_result = await db.execute(
                select(ProductModel).where(ProductModel.barcode == body.barcode)
            )
            product = catalog_result.scalar_one_or_none()
            if product:
                product_name = product.name.strip()
                image_url = image_url or product.image_url
                brand = brand or product.brand

    if not product_name:
        raise HTTPException(
            status_code=422,
            detail="Product name is required when the barcode is not in the catalog",
        )

    price = PriceModel(
        product_name=product_name,
        barcode=body.barcode,
        price=body.price,
        supermarket=body.supermarket,
        brand=brand,
        image_url=image_url,
        user_id=current_user.id,
        latitude=body.latitude,
        longitude=body.longitude,
    )
    db.add(price)

    # Seed the shared product catalog from every valid community price report.
    if body.barcode and product_name:
        product_result = await db.execute(
            select(ProductModel).where(ProductModel.barcode == body.barcode)
        )
        product = product_result.scalar_one_or_none()
        if product is None:
            db.add(ProductModel(
                barcode=body.barcode,
                name=product_name,
                brand=brand,
                image_url=image_url,
                source="community",
            ))
        else:
            product.name = product_name
            product.brand = brand or product.brand
            product.image_url = image_url or product.image_url

    # Gamification: incrementa contributions do usuário
    current_user.contributions += 1
    current_user.xp += 10

    await db.commit()
    await db.refresh(price)
    return _to_out(price)


def _to_out(p: PriceModel) -> PriceOut:
    return PriceOut(
        id=str(p.id),
        product_name=p.product_name,
        barcode=p.barcode,
        price=p.price,
        supermarket=p.supermarket,
        brand=p.brand,
        image_url=p.image_url,
        user_id=str(p.user_id) if p.user_id else None,
        created_at=p.created_at.isoformat(),
    )
