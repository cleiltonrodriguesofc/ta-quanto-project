"""Municipality-scoped comparison; reference amounts are calculated and stored server-side."""
from datetime import datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from itertools import combinations, chain
import json
from uuid import UUID
from zoneinfo import ZoneInfo
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.application.regions import REGION_PATTERN
from app.core.application.gamification import lock_user
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.image_urls import safe_image_url
from app.core.infrastructure.database.models import (
    PriceModel, ProductModel, SupermarketModel, UserModel, ShoppingQuoteModel, ShoppingPurchaseModel,
)

router = APIRouter(prefix="/api/v1/shopping", tags=["shopping"])


class ShoppingItem(BaseModel):
    barcode: str = Field(min_length=1, max_length=100)
    quantity: int = Field(ge=1, le=99)


class ComparisonRequest(BaseModel):
    city: str = Field(max_length=130, pattern=REGION_PATTERN)
    items: list[ShoppingItem] = Field(min_length=1, max_length=30)
    max_age_days: int = Field(default=7, ge=1, le=30)


class CompleteRequest(BaseModel):
    quote_id: UUID
    strategy: str = Field(pattern="^(single|two|split)$")
    paid_cents: int = Field(gt=0, le=100_000_000)
    all_items_purchased: bool


def cents(price):
    return int((Decimal(str(price)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def optimize(options, quantities):
    """Find exact minimum for one or two stores and unrestricted item-wise minimum."""
    missing = [barcode for barcode, entries in options.items() if not entries]
    if missing:
        return {}, missing, False
    stores = sorted({entry["store_id"] for entries in options.values() for entry in entries})
    by_product = {barcode: {entry["store_id"]: entry for entry in entries} for barcode, entries in options.items()}

    def plan(allowed=None):
        lines = []
        for barcode, quantity in quantities.items():
            entries = by_product[barcode]
            choices = entries.values() if allowed is None else (entries[s] for s in allowed if s in entries)
            best = min(choices, key=lambda entry: (entry["unit_cents"], entry["store_id"]), default=None)
            if best is None:
                return None
            lines.append({**best, "quantity": quantity, "total_cents": best["unit_cents"] * quantity})
        return {"total_cents": sum(line["total_cents"] for line in lines),
                "store_count": len({line["store_id"] for line in lines}), "lines": lines}

    def minimum(plans):
        return min((p for p in plans if p is not None),
                   key=lambda p: (p["total_cents"], p["store_count"]), default=None)

    single = minimum(plan((store,)) for store in stores)
    # Bound quadratic work in very large cities. Never label an approximation as optimal.
    pair_skipped = len(stores) > 150
    two = None if pair_skipped else minimum(chain([single], (plan(pair) for pair in combinations(stores, 2))))
    return {"single": single, "two": two, "split": plan()}, [], pair_skipped


@router.post("/compare")
async def compare(body: ComparisonRequest, db: AsyncSession = Depends(get_db),
                  user: UserModel = Depends(get_current_user)):
    quantities = {item.barcode: item.quantity for item in body.items}
    if len(quantities) != len(body.items):
        raise HTTPException(422, "Não repita produtos na lista.")
    now = datetime.utcnow()
    latest = select(PriceModel.id.label("id"), func.row_number().over(
        partition_by=(PriceModel.barcode, PriceModel.supermarket_id),
        order_by=(PriceModel.created_at.desc(), PriceModel.id.desc())).label("rank")).join(
        SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id).where(
        SupermarketModel.city_key == body.city, PriceModel.barcode.in_(quantities),
        PriceModel.created_at >= now - timedelta(days=body.max_age_days),
        PriceModel.created_at <= now).subquery()
    rows = (await db.execute(select(PriceModel, SupermarketModel, ProductModel.name, ProductModel.image_url).join(
        latest, latest.c.id == PriceModel.id).join(SupermarketModel, SupermarketModel.id == PriceModel.supermarket_id)
        .outerjoin(ProductModel, PriceModel.barcode == ProductModel.barcode)
        .where(latest.c.rank == 1, PriceModel.price > 0, PriceModel.price <= 100000))).all()
    options = {barcode: [] for barcode in quantities}
    for price, store, product_name, catalog_image in rows:
        amount = cents(price.price)
        if amount <= 0:
            continue
        options[price.barcode].append({"barcode": price.barcode, "name": product_name or price.product_name,
            "image_url": safe_image_url(catalog_image) or safe_image_url(price.image_url),
            "store_id": str(store.id), "store_name": store.name, "address": store.address,
            "latitude": store.latitude, "longitude": store.longitude,
            "unit_cents": amount, "reported_at": price.created_at.isoformat() + "Z"})
    plans, missing, pair_skipped = optimize(options, quantities)
    if missing:
        return {"quote_id": None, "missing": missing, "plans": plans, "pair_skipped": pair_skipped,
                "reference_cents": None, "max_age_days": body.max_age_days}
    reference = plans["single"]["total_cents"] if plans["single"] else None
    # Bound stored totals and avoid integer overflow on unrealistic contributions.
    if any(plan and plan["total_cents"] > 100_000_000 for plan in plans.values()):
        raise HTTPException(422, "Valor de cesta fora do limite permitido.")
    user = await lock_user(db, user.id)
    recent_count = await db.scalar(select(func.count()).select_from(ShoppingQuoteModel).where(
        ShoppingQuoteModel.user_id == user.id, ShoppingQuoteModel.created_at >= now - timedelta(hours=1)))
    if recent_count >= 60:
        raise HTTPException(429, "Limite de comparações por hora atingido. Tente novamente mais tarde.")
    quote = ShoppingQuoteModel(user_id=user.id, city_key=body.city, payload=json.dumps(plans),
                               reference_cents=reference, created_at=now)
    db.add(quote)
    await db.commit()
    await db.refresh(quote)
    return {"quote_id": str(quote.id), "missing": [], "plans": plans, "pair_skipped": pair_skipped,
            "reference_cents": reference, "max_age_days": body.max_age_days}


@router.post("/complete")
async def complete(body: CompleteRequest, db: AsyncSession = Depends(get_db),
                   user: UserModel = Depends(get_current_user)):
    if not body.all_items_purchased:
        raise HTTPException(422, "Confirme que todos os itens foram comprados.")
    user = await lock_user(db, user.id)
    quote = await db.get(ShoppingQuoteModel, str(body.quote_id))
    if not quote or quote.user_id != user.id:
        raise HTTPException(404, "Comparação não encontrada.")
    previous = await db.scalar(select(ShoppingPurchaseModel).where(ShoppingPurchaseModel.quote_id == quote.id))
    if previous:
        return purchase_out(previous)
    if quote.created_at < datetime.utcnow() - timedelta(days=7):
        raise HTTPException(409, "Faça uma nova comparação antes de concluir a compra.")
    if not json.loads(quote.payload).get(body.strategy):
        raise HTTPException(422, "Estratégia indisponível.")
    purchase = ShoppingPurchaseModel(user_id=user.id, quote_id=quote.id, paid_cents=body.paid_cents,
                                     reference_cents=quote.reference_cents)
    db.add(purchase)
    await db.commit()
    await db.refresh(purchase)
    return purchase_out(purchase)


def purchase_out(p):
    return {"id": str(p.id), "paid_cents": p.paid_cents, "reference_cents": p.reference_cents,
            "difference_cents": p.reference_cents - p.paid_cents if p.reference_cents is not None else None,
            "created_at": p.created_at.isoformat() + "Z"}


@router.get("/history")
async def history(db: AsyncSession = Depends(get_db), user: UserModel = Depends(get_current_user)):
    # Calendar month in Brazil; use timezone-aware boundaries converted to naive UTC storage.
    from datetime import timezone
    local = datetime.now(ZoneInfo("America/Sao_Paulo"))
    start = local.replace(day=1, hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc).replace(tzinfo=None)
    rows = (await db.execute(select(ShoppingPurchaseModel).where(
        ShoppingPurchaseModel.user_id == user.id, ShoppingPurchaseModel.created_at >= start)
        .order_by(ShoppingPurchaseModel.created_at.desc()))).scalars().all()
    entries = [purchase_out(row) for row in rows]
    return {"paid_cents": sum(row["paid_cents"] for row in entries),
            "difference_cents": sum(row["difference_cents"] for row in entries if row["difference_cents"] is not None),
            "comparable_count": sum(row["difference_cents"] is not None for row in entries),
            "purchase_count": len(entries), "purchases": entries[:100]}
