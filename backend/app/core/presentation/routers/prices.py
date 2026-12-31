"""
Prices router — GET /api/v1/prices, POST /api/v1/prices
"""
import asyncio
import time
from datetime import datetime, timedelta
from typing import Literal, Optional
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func, case, literal, text
from app.core.application.gamification import award
from app.core.application.price_activity import price_attributions
from app.core.infrastructure.image_urls import safe_image_url
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.database.models import PriceModel, ProductModel, UserModel, SupermarketModel, PriceContributionModel
from app.core.application.regions import price_region, REGION_PATTERN
from app.core.application.product_search import folded, matching_products, search_key
from app.core.infrastructure.auth.dependencies import get_current_user, get_optional_current_user
from app.core.infrastructure.product_lookup import is_identified_product_name
from app.core.infrastructure.product_photos import store_product_photo

router = APIRouter(prefix="/api/v1/prices", tags=["prices"])


class PriceOut(BaseModel):
    id: str
    product_name: str
    barcode: Optional[str]
    price: float
    supermarket: str
    supermarket_id: Optional[str] = None
    city_key: Optional[str] = None
    brand: Optional[str]
    image_url: Optional[str]
    user_id: Optional[str]
    created_at: str
    actor_first_name: Optional[str] = None
    action: Optional[Literal["registered", "updated", "confirmed", "reported"]] = None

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


async def _calculate_price_stats(db: AsyncSession, city: str | None = None) -> PriceStatsOut:
    # Um produto identificado pelo código de barras não pode se misturar
    # com um registro legado sem código. Para estes, usamos o nome normalizado.
    barcode = func.nullif(func.trim(PriceModel.barcode), "")
    name = func.lower(func.trim(PriceModel.product_name))
    product_key = case(
        (barcode.is_not(None), literal("gtin:") + barcode),
        else_=literal("name:") + name,
    )
    store_key = PriceModel.supermarket_id

    latest = select(
        product_key.label("product_key"),
        SupermarketModel.city_key.label("city_key"),
        func.round(PriceModel.price * 100).label("cents"),
        func.row_number().over(
            partition_by=(product_key, store_key),
            order_by=(PriceModel.created_at.desc(), PriceModel.id.desc()),
        ).label("position"),
    ).join(SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id).where(
        SupermarketModel.city_key.is_not(None), price_region(city), barcode.is_not(None),
        PriceModel.barcode.in_(select(ProductModel.barcode).where(ProductModel.barcode != "0000000000000")),
    ).subquery()

    # Somente a cotação mais recente de cada produto em cada supermercado.
    # Trabalhar em centavos evita acumular diferenças de ponto flutuante.
    ranges = select(
        (func.max(latest.c.cents) - func.min(latest.c.cents)).label("difference"),
    ).where(
        latest.c.position == 1,
        latest.c.cents > 0,
    ).group_by(latest.c.product_key, latest.c.city_key).subquery()

    total_count = select(func.count()).select_from(PriceModel).where(price_region(city)).scalar_subquery()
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
async def get_price_stats(db: AsyncSession = Depends(get_db), city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN)):
    if city is not None:
        return await _calculate_price_stats(db, city)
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
    product_name: str = Field(max_length=255)
    barcode: str = Field(min_length=1, max_length=100)
    price: float = Field(gt=0, allow_inf_nan=False)
    supermarket: str = Field(min_length=1, max_length=255)
    brand: Optional[str] = Field(default=None, max_length=255)
    image_url: Optional[str] = Field(default=None, max_length=2048)
    owner_user_id: Optional[str] = None
    client_key: Optional[str] = Field(default=None, min_length=1, max_length=120)
    city_key: Optional[str] = Field(default=None, max_length=130, pattern=REGION_PATTERN)
    supermarket_id: Optional[UUID] = None
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)

    @field_validator("barcode", "supermarket")
    @classmethod
    def strip_required_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be blank")
        return value

    @field_validator("barcode")
    @classmethod
    def reject_placeholder_barcode(cls, value: str) -> str:
        if set(value) == {"0"}:
            raise ValueError("invalid placeholder barcode")
        return value

    @field_validator("product_name", "brand")
    @classmethod
    def strip_optional_product_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return value.strip() or None


@router.get("/", response_model=list[PriceOut])
async def get_prices(
    limit: int = Query(50, ge=1, le=200),
    city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN),
    db: AsyncSession = Depends(get_db),
    viewer: UserModel | None = Depends(get_optional_current_user),
):
    result = await db.execute(select(PriceModel, ProductModel, SupermarketModel).outerjoin(
        ProductModel, ProductModel.barcode == PriceModel.barcode).outerjoin(
            SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id).where(price_region(city), PriceModel.supermarket_id.is_not(None), ProductModel.barcode.is_not(None), ProductModel.barcode != "0000000000000").order_by(desc(PriceModel.created_at)).limit(limit))
    return await _rows_to_out(db, result.all(), viewer.id if viewer else None)


@router.get("/current-products", response_model=list[PriceOut])
async def get_current_products(
    limit: int = Query(40, ge=1, le=100),
    offset: int = Query(0, ge=0),
    q: str = Query("", max_length=100),
    supermarket: str | None = Query(None, max_length=255),
    supermarket_id: UUID | None = Query(None),
    city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN),
    db: AsyncSession = Depends(get_db),
    viewer: UserModel | None = Depends(get_optional_current_user),
):
    # First choose the newest report per barcode/store, then the cheapest
    # among those current prices. A historic low cannot become today's offer.
    dialect = db.get_bind().dialect.name
    store_filter = literal(True)
    if supermarket_id is not None:
        store_filter = PriceModel.supermarket_id == str(supermarket_id)
    elif supermarket:
        # Compatibility for older APKs: a name is only a lookup within a city,
        # never a store identity. Ambiguous branches must be selected by UUID.
        if not city:
            raise HTTPException(422, "Selecione a cidade e a filial.")
        matches = (await db.execute(select(SupermarketModel.id).where(
            SupermarketModel.city_key == city,
            folded(SupermarketModel.name, dialect) == search_key(supermarket)
        ).limit(2))).scalars().all()
        if len(matches) != 1:
            raise HTTPException(422, "Selecione a filial pelo ID.")
        store_filter = PriceModel.supermarket_id == matches[0]
    latest = select(PriceModel.id.label("id"), PriceModel.barcode.label("barcode"),
        PriceModel.price.label("price"), PriceModel.created_at.label("created_at"),
        func.row_number().over(partition_by=(PriceModel.barcode, PriceModel.supermarket_id),
            order_by=(PriceModel.created_at.desc(), PriceModel.id.desc())).label("position")
    ).where(PriceModel.barcode.is_not(None), PriceModel.barcode != "", PriceModel.supermarket_id.is_not(None), PriceModel.barcode.in_(select(ProductModel.barcode).where(ProductModel.barcode != "0000000000000")), price_region(city), store_filter).subquery()
    best = select(latest.c.id, func.row_number().over(partition_by=latest.c.barcode,
        order_by=(latest.c.price, latest.c.created_at.desc(), latest.c.id.desc())).label("position")
    ).where(latest.c.position == 1, latest.c.price > 0).subquery()
    query = select(PriceModel, ProductModel, SupermarketModel).join(best, best.c.id == PriceModel.id).outerjoin(
        ProductModel, ProductModel.barcode == PriceModel.barcode).outerjoin(
            SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id).where(best.c.position == 1)
    if q.strip():
        query = query.where(matching_products(q, dialect, ProductModel.name, ProductModel.brand, PriceModel.barcode))
    rows = (await db.execute(query.order_by(folded(ProductModel.name, dialect), PriceModel.barcode)
        .offset(offset).limit(limit))).all()
    return await _rows_to_out(db, rows, viewer.id if viewer else None)


@router.get("/recent-products", response_model=list[PriceOut])
async def get_recent_products(db: AsyncSession = Depends(get_db), viewer: UserModel | None = Depends(get_optional_current_user), city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN)):
    barcode = func.nullif(func.trim(PriceModel.barcode), "")
    key = case((barcode.is_not(None), literal("gtin:") + barcode),
               else_=literal("name:") + func.lower(func.trim(PriceModel.product_name)))
    # A cotação mais recente por produto e supermercado, de qualquer usuário.
    # Evita que confirmações/histórico da mesma loja ocupem vários cartões,
    # mas não esconde preços recentes do mesmo produto em outras lojas.
    store_key = PriceModel.supermarket_id
    ranked = select(PriceModel.id.label("id"), func.row_number().over(
        partition_by=(key, store_key), order_by=(PriceModel.created_at.desc(), PriceModel.id.desc())
    ).label("position")).where(price_region(city), PriceModel.supermarket_id.is_not(None), PriceModel.barcode.in_(select(ProductModel.barcode).where(ProductModel.barcode != "0000000000000"))).subquery()
    rows = (await db.execute(select(PriceModel, ProductModel, SupermarketModel)
        .join(ranked, ranked.c.id == PriceModel.id)
        .outerjoin(ProductModel, ProductModel.barcode == PriceModel.barcode)
        .outerjoin(SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id)
        .where(ranked.c.position == 1)
        .order_by(PriceModel.created_at.desc(), PriceModel.id.desc()).limit(5))).all()
    return await _rows_to_out(db, rows, viewer.id if viewer else None)


@router.get("/barcode/{barcode}", response_model=list[PriceOut])
async def get_prices_by_barcode(barcode: str, db: AsyncSession = Depends(get_db), viewer: UserModel | None = Depends(get_optional_current_user), city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN)):
    result = await db.execute(
        select(PriceModel, ProductModel, SupermarketModel).outerjoin(ProductModel, ProductModel.barcode == PriceModel.barcode)
        .outerjoin(SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id)
        .where(PriceModel.barcode == barcode, price_region(city), PriceModel.supermarket_id.is_not(None), ProductModel.barcode.is_not(None), ProductModel.barcode != "0000000000000").order_by(desc(PriceModel.created_at))
    )
    return await _rows_to_out(db, result.all(), viewer.id if viewer else None)


@router.get("/user/{user_id}", response_model=list[PriceOut])
async def get_prices_by_user(user_id: UUID, db: AsyncSession = Depends(get_db), current_user: UserModel = Depends(get_current_user)):
    if str(user_id) != str(current_user.id):
        raise HTTPException(404, "Histórico não encontrado")
    result = await db.execute(
        select(PriceModel, ProductModel, SupermarketModel)
        .outerjoin(ProductModel, ProductModel.barcode == PriceModel.barcode)
        .outerjoin(SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id)
        .where(PriceModel.user_id == current_user.id).order_by(desc(PriceModel.created_at))
    )
    return await _rows_to_out(db, result.all(), current_user.id)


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
    if body.client_key:
        accepted = (await db.execute(select(PriceContributionModel).where(
            PriceContributionModel.user_id == current_user.id,
            PriceContributionModel.client_key == body.client_key,
        ))).scalar_one_or_none()
        if accepted is not None:
            existing_price = await db.get(PriceModel, accepted.price_id)
            if existing_price is None or existing_price.user_id != current_user.id:
                raise HTTPException(409, "Contribuição anterior não está mais disponível.")
            return await _one_to_out(db, existing_price, viewer_id=current_user.id)
    # A submission must identify a registered branch. Older clients can resolve
    # a unique branch by city + name, but the stored relationship is always its ID.
    market = None
    if body.supermarket_id:
        market = await db.get(SupermarketModel, str(body.supermarket_id))
        if not market or not market.city_key or (body.city_key and market.city_key != body.city_key):
            raise HTTPException(422, "Supermercado não pertence à cidade selecionada.")
    elif body.city_key:
        matches = (await db.execute(select(SupermarketModel).where(
            folded(SupermarketModel.name, db.get_bind().dialect.name) == search_key(body.supermarket),
            SupermarketModel.city_key == body.city_key,
        ).limit(2))).scalars().all()
        if len(matches) == 1:
            market = matches[0]
    if market is None:
        raise HTTPException(422, "Selecione uma filial cadastrada na sua cidade.")

    # Different users may introduce the same barcode concurrently. Serialize the
    # catalog creation, not the display name supplied with each price.
    if db.get_bind().dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"),
                         {"key": "price-product:" + body.barcode})
    product = await db.get(ProductModel, body.barcode)
    new_product = product is None or not is_identified_product_name(product.name, body.barcode)
    if new_product:
        name = (body.product_name or "").strip()
        if not is_identified_product_name(name, body.barcode):
            raise HTTPException(422, "Product name is required when the barcode is not in the catalog")
        # Do not let a new price silently resolve contradictory historical identities.
        historical = (await db.execute(select(func.distinct(func.lower(func.trim(PriceModel.product_name))))
            .where(PriceModel.barcode == body.barcode))).scalars().all()
        identified = {n for n in historical if is_identified_product_name(n, body.barcode)}
        if len(identified) > 1:
            raise HTTPException(409, "Código de produto em revisão. Confirme o cadastro do produto.")
        if product is None:
            product = ProductModel(barcode=body.barcode, name=name, brand=body.brand, source="community")
            db.add(product)
        else:
            product.name = name
            product.brand = body.brand or product.brand
        await db.flush()
    # Existing catalogue metadata is authoritative. Price submissions cannot
    # rename products, change their brands or attach arbitrary image URLs.
    product_name, brand = product.name, product.brand
    now = datetime.utcnow()
    start_of_day = (now - timedelta(hours=3)).replace(hour=3, minute=0, second=0, microsecond=0)
    store_id, market_name = market.id, market.name
    same_pair = (PriceModel.barcode == body.barcode, PriceModel.supermarket_id == store_id)
    previous = (await db.execute(select(PriceModel).where(*same_pair)
        .order_by(desc(PriceModel.created_at)).limit(1))).scalar_one_or_none()
    own_today = (await db.execute(select(PriceModel).where(
        *same_pair, PriceModel.user_id == current_user.id, PriceModel.created_at >= start_of_day
    ).order_by(desc(PriceModel.created_at)).limit(1))).scalar_one_or_none()
    if own_today is not None and round(own_today.price, 2) == round(body.price, 2):
        # Legacy replay remains idempotent; a new client key is acknowledged atomically.
        if body.client_key:
            db.add(PriceContributionModel(user_id=current_user.id, client_key=body.client_key,
                price_id=own_today.id, barcode=body.barcode, supermarket_id=store_id,
                city_key=market.city_key if market else None, kind="acknowledgement", amount=body.price))
            await db.commit()
        return await _one_to_out(db, own_today, viewer_id=current_user.id)

    if own_today is not None:
        kind = "correction"
        # Keep one current report per account, barcode and market per day. No extra XP.
        price = own_today
        price.price = body.price
        price.latitude = None if market else body.latitude
        price.longitude = None if market else body.longitude
        price.created_at = now
    else:
        price = PriceModel(
            product_name=product_name, barcode=body.barcode, price=body.price,
            supermarket=market_name, supermarket_id=store_id, brand=brand, image_url=None,
            user_id=current_user.id, latitude=None if market else body.latitude, longitude=None if market else body.longitude, created_at=now,
        )
        db.add(price)
        await db.flush()
        # Credit one event per persisted report, not a client-supplied action.
        confirmation = previous is not None and previous.user_id != current_user.id and round(previous.price, 2) == round(body.price, 2)
        reward_kind = "product" if new_product and previous is None else "confirmation" if confirmation else "price"
        kind = reward_kind if reward_kind != "price" else ("registered" if previous is None else "update")
        current_user.contributions += 1
        await award(db, current_user, "price:" + str(price.id), reward_kind, now,
                    previous.user_id if confirmation else None)

    db.add(PriceContributionModel(user_id=current_user.id, client_key=body.client_key,
        price_id=price.id, barcode=body.barcode, supermarket_id=store_id,
        city_key=market.city_key if market else None, kind=kind, amount=body.price, created_at=now))
    await db.commit()
    _invalidate_stats()
    await db.refresh(price)
    return await _one_to_out(db, price, viewer_id=current_user.id)


class PricePhotoRequest(BaseModel):
    image: str = Field(min_length=4, max_length=5_600_000)


@router.post("/{price_id}/photo", response_model=PriceOut)
async def attach_price_photo(
    price_id: UUID,
    body: PricePhotoRequest,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    # A user may upload a photo only to their own contribution.
    price = (await db.execute(select(PriceModel).where(PriceModel.id == str(price_id),
        PriceModel.user_id == current_user.id))).scalar_one_or_none()
    if price is None:
        raise HTTPException(404, "Preço não encontrado")
    barcode = price.barcode
    owner_id = current_user.id
    # Release the connection while doing CPU/network work.
    await db.commit()
    image_url = await store_product_photo(body.image)
    price = (await db.execute(select(PriceModel).where(PriceModel.id == str(price_id),
        PriceModel.user_id == owner_id))).scalar_one_or_none()
    if price is None:
        raise HTTPException(404, "Preço não encontrado")
    product = await db.get(ProductModel, barcode) if barcode else None
    if not barcode or set(barcode) == {"0"}:
        raise HTTPException(409, "Código de produto inválido; revise o produto antes da foto.")
    if product is None:
        names = (await db.execute(select(func.distinct(func.lower(func.trim(PriceModel.product_name))))
            .where(PriceModel.barcode == barcode))).scalars().all()
        if len({n for n in names if is_identified_product_name(n, barcode)}) != 1:
            raise HTTPException(409, "Código de produto em revisão.")
    if product is None or product.image_url != image_url:
        market = await db.get(SupermarketModel, price.supermarket_id) if price.supermarket_id else None
        db.add(PriceContributionModel(user_id=owner_id, price_id=price.id, barcode=barcode or "",
            supermarket_id=price.supermarket_id, city_key=market.city_key if market else None,
            kind="photo", amount=price.price))
    if product is not None:
        product.image_url = image_url
        if barcode and not is_identified_product_name(product.name, barcode) and is_identified_product_name(price.product_name, barcode):
            product.name = price.product_name
            product.brand = price.brand or product.brand
    elif barcode and is_identified_product_name(price.product_name, barcode):
        # Some older community prices predate the national catalogue. A
        # successfully uploaded photo must be discoverable in every city.
        db.add(ProductModel(barcode=barcode, name=price.product_name, brand=price.brand,
                            image_url=image_url, source="community"))
    await db.commit()
    await db.refresh(price)
    return await _one_to_out(db, price, viewer_id=owner_id)


async def _rows_to_out(db, rows, viewer_id=None):
    attributions = await price_attributions(db, [p for p, _, _ in rows])
    return [_to_out(p, product, market, viewer_id, attributions.get(str(p.id)))
            for p, product, market in rows]


async def _one_to_out(db, p, viewer_id=None):
    product = await db.get(ProductModel, p.barcode) if p.barcode else None
    market = await db.get(SupermarketModel, p.supermarket_id) if p.supermarket_id else None
    return (await _rows_to_out(db, [(p, product, market)], viewer_id))[0]


def _to_out(p: PriceModel, product: ProductModel | None = None,
            market: SupermarketModel | None = None, viewer_id: str | None = None,
            attribution: dict | None = None) -> PriceOut:
    return PriceOut(
        id=str(p.id),
        product_name=product.name if product else p.product_name,
        barcode=p.barcode,
        price=p.price,
        supermarket=market.name if market else p.supermarket,
        supermarket_id=str(p.supermarket_id) if p.supermarket_id else None,
        city_key=market.city_key if market else None,
        brand=product.brand if product else p.brand,
        image_url=safe_image_url(product.image_url if product else p.image_url),
        user_id=str(p.user_id) if viewer_id is not None and str(p.user_id) == str(viewer_id) else None,
        created_at=p.created_at.isoformat() + "Z",
        **(attribution or {}),
    )
