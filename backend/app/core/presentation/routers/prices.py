"""
Prices router — GET /api/v1/prices, POST /api/v1/prices
"""
import asyncio
import time
from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func, case, literal
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import PriceModel, ProductModel, UserModel
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.product_lookup import is_identified_product_name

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


class PriceStatsOut(BaseModel):
    prices_count: int
    potential_savings: float


# Cache curto por processo para que a tela inicial não consulte toda a tabela
# a cada abertura. Uma contribuição concluída invalida o resultado.
_STATS_TTL_SECONDS = 60
_stats_cache: tuple[float, PriceStatsOut] | None = None
_stats_generation = 0
_stats_lock = asyncio.Lock()


def _invalidate_stats() -> None:
    global _stats_cache, _stats_generation
    _stats_cache = None
    _stats_generation += 1


async def _calculate_price_stats(db: AsyncSession) -> PriceStatsOut:
    # Um produto identificado pelo código de barras não pode se misturar
    # com um registro legado sem código. Para estes, usamos o nome normalizado.
    barcode = func.nullif(func.trim(PriceModel.barcode), "")
    name = func.lower(func.trim(PriceModel.product_name))
    product_key = case(
        (barcode.is_not(None), literal("gtin:") + barcode),
        else_=literal("name:") + name,
    )
    store_key = func.lower(func.trim(PriceModel.supermarket))

    latest = select(
        product_key.label("product_key"),
        func.round(PriceModel.price * 100).label("cents"),
        func.row_number().over(
            partition_by=(product_key, store_key),
            order_by=(PriceModel.created_at.desc(), PriceModel.id.desc()),
        ).label("position"),
    ).where(
        store_key != "",
        (barcode.is_not(None)) | (name.not_in(("", "unknown product", "produto desconhecido"))),
    ).subquery()

    # Somente a cotação mais recente de cada produto em cada supermercado.
    # Trabalhar em centavos evita acumular diferenças de ponto flutuante.
    ranges = select(
        (func.max(latest.c.cents) - func.min(latest.c.cents)).label("difference"),
    ).where(
        latest.c.position == 1,
        latest.c.cents > 0,
    ).group_by(latest.c.product_key).subquery()

    total_count = select(func.count()).select_from(PriceModel).scalar_subquery()
    stmt = select(
        total_count.label("prices_count"),
        func.coalesce(func.sum(ranges.c.difference), 0).label("savings_cents"),
    ).select_from(ranges)
    row = (await db.execute(stmt)).one()
    return PriceStatsOut(
        prices_count=row.prices_count,
        potential_savings=float(row.savings_cents) / 100,
    )


@router.get("/stats", response_model=PriceStatsOut)
async def get_price_stats(db: AsyncSession = Depends(get_db)):
    global _stats_cache
    async with _stats_lock:
        if _stats_cache is not None and time.monotonic() < _stats_cache[0]:
            return _stats_cache[1]
        generation = _stats_generation
        stats = await _calculate_price_stats(db)
        # Uma gravação durante a consulta não pode recolocar dados antigos no cache.
        if generation == _stats_generation:
            _stats_cache = (time.monotonic() + _STATS_TTL_SECONDS, stats)
        return stats


class RegisterPriceRequest(BaseModel):
    product_name: str
    barcode: str = Field(min_length=1, max_length=100)
    price: float = Field(gt=0, allow_inf_nan=False)
    supermarket: str = Field(min_length=1, max_length=255)
    brand: Optional[str] = Field(default=None, max_length=255)
    image_url: Optional[str] = None
    owner_user_id: Optional[str] = None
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
    if body.owner_user_id is not None and body.owner_user_id != str(current_user.id):
        raise HTTPException(status_code=409, detail="Contribution belongs to another account")
    # Serialize same-account awards on PostgreSQL to prevent parallel duplicate credit.
    current_user = (await db.execute(select(UserModel).where(UserModel.id == current_user.id)
        .with_for_update().execution_options(populate_existing=True))).scalar_one()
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

    if not is_identified_product_name(product_name, body.barcode):
        raise HTTPException(
            status_code=422,
            detail="Product name is required when the barcode is not in the catalog",
        )

    now = datetime.utcnow()
    start_of_day = (now - timedelta(hours=3)).replace(hour=3, minute=0, second=0, microsecond=0)
    store = body.supermarket.strip().lower()
    same_pair = (PriceModel.barcode == body.barcode, func.lower(func.trim(PriceModel.supermarket)) == store)
    previous = (await db.execute(select(PriceModel).where(*same_pair)
        .order_by(desc(PriceModel.created_at)).limit(1))).scalar_one_or_none()
    own_today = (await db.execute(select(PriceModel).where(
        *same_pair, PriceModel.user_id == current_user.id, PriceModel.created_at >= start_of_day
    ).order_by(desc(PriceModel.created_at)).limit(1))).scalar_one_or_none()
    if own_today is not None and round(own_today.price, 2) == round(body.price, 2):
        # Idempotent replay, including retries after an interrupted sync.
        return _to_out(own_today)
    product = (await db.execute(select(ProductModel).where(ProductModel.barcode == body.barcode))).scalar_one_or_none()
    new_product = product is None or not is_identified_product_name(product.name, body.barcode)

    if own_today is not None:
        # Keep one current report per account, barcode and market per day. No extra XP.
        price = own_today
        price.product_name = product_name
        price.price = body.price
        price.brand = brand or price.brand
        price.image_url = image_url or price.image_url
        price.latitude = body.latitude
        price.longitude = body.longitude
        price.created_at = now
    else:
        price = PriceModel(
            product_name=product_name, barcode=body.barcode, price=body.price,
            supermarket=body.supermarket, brand=brand, image_url=image_url,
            user_id=current_user.id, latitude=body.latitude, longitude=body.longitude, created_at=now,
        )
        db.add(price)
        # Server derives the reward; never accept XP amounts from the client.
        reward = 20 if new_product and previous is None else (
            10 if previous is None else 2 if round(previous.price, 2) == round(body.price, 2) else 5
        )
        current_user.contributions += 1
        current_user.xp += reward
        current_user.level = current_user.xp // 50 + 1

    # Seed the shared catalog from each valid community price report.
    if product is None:
        db.add(ProductModel(
            barcode=body.barcode, name=product_name, brand=brand,
            image_url=image_url, source="community",
        ))
    else:
        product.name = product_name
        product.brand = brand or product.brand
        product.image_url = image_url or product.image_url

    await db.commit()
    _invalidate_stats()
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
        created_at=p.created_at.isoformat() + "Z",
    )
