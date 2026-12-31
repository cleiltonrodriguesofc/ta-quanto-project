"""Catálogo próprio de produtos e fallback de consulta a fontes externas."""
import logging
from datetime import datetime
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from app.core.application.product_search import folded, matching_products
from sqlalchemy import and_, case, desc, false, func, select, union_all
from app.core.application.regions import REGION_PATTERN, price_region
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.infrastructure.image_urls import safe_image_url
from app.core.infrastructure.auth.dependencies import get_current_user
from app.core.infrastructure.database.models import PriceModel, ProductModel, UserModel
from app.core.infrastructure.database.session import get_db
from app.core.infrastructure.product_lookup import (
    UNKNOWN_PRODUCT_NAMES, is_identified_product_name, lookup_free_product,
)

logger = logging.getLogger("taquanto.products")
router = APIRouter(prefix="/api/v1/products", tags=["products"])
OFF_USER_AGENT = "TaQuanto/1.0 (https://github.com/cleiltonrodriguesofc/ta-quanto-project)"


class ProductOut(BaseModel):
    barcode: str
    name: str
    brand: Optional[str] = None
    image_url: Optional[str] = None
    avg_price: Optional[float] = None
    supermarket: Optional[str] = None
    categories: list[str] = Field(default_factory=list)
    source: Optional[str] = None
    source_license: Optional[str] = None
    updated_at: Optional[datetime] = None


class BrowseProductOut(BaseModel):
    barcode: str
    name: str
    brand: Optional[str] = None
    image_url: Optional[str] = None
    best_price: Optional[float] = None
    supermarket: Optional[str] = None
    updated_at: Optional[datetime] = None


class ProductUpsert(BaseModel):
    barcode: str
    name: str
    brand: Optional[str] = None
    image_url: Optional[str] = None
    categories: list[str] = Field(default_factory=list)

    @field_validator("barcode")
    @classmethod
    def valid_barcode(cls, value: str) -> str:
        value = value.strip()
        if not value or len(value) > 100 or set(value) == {"0"}:
            raise ValueError("Código de produto inválido.")
        return value


def _categories(value: str | None) -> list[str]:
    if not value:
        return []
    return [item for item in value.strip("|").split("|") if item]


def _out(product: ProductModel, avg_price: float | None = None, supermarket: str | None = None) -> ProductOut:
    return ProductOut(
        barcode=product.barcode,
        name=product.name,
        brand=product.brand,
        image_url=safe_image_url(product.image_url),
        avg_price=avg_price,
        supermarket=supermarket,
        categories=_categories(product.categories),
        source=product.source,
        source_license=product.source_license,
        updated_at=product.updated_at,
    )


async def _save_product(
    db: AsyncSession,
    barcode: str,
    name: str,
    brand: str | None = None,
    image_url: str | None = None,
    categories: list[str] | None = None,
    source: str = "community",
    source_license: str | None = None,
) -> ProductModel:
    result = await db.execute(select(ProductModel).where(ProductModel.barcode == barcode))
    row = result.scalar_one_or_none()
    image_url = safe_image_url(image_url)
    encoded_categories = "|" + "|".join(categories or []) + "|"
    if row is None:
        row = ProductModel(
            barcode=barcode, name=name.strip(), brand=brand, image_url=image_url,
            categories=encoded_categories, source=source, source_license=source_license,
        )
        db.add(row)
    else:
        if name.strip():
            row.name = name.strip()
        row.brand = brand or row.brand
        photo_base = settings.supabase_url.rstrip('/') + '/storage/v1/object/public/'
        if not (settings.supabase_url and (row.image_url or '').startswith(photo_base)):
            row.image_url = image_url or row.image_url
        row.categories = encoded_categories if categories else row.categories
        row.source = source if source != "community" else row.source
        row.source_license = source_license or row.source_license
        row.updated_at = datetime.utcnow()
    await db.flush()
    return row


@router.get("/catalog", response_model=list[ProductOut])
async def get_catalog(
    category: str | None = Query(None, description="Category tag, for example en:beverages"),
    q: str | None = Query(None, max_length=100),
    limit: int = Query(200, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """List cached products, preferring the items users scan most often."""
    query = select(ProductModel)
    dialect = db.get_bind().dialect.name
    if q and q.strip():
        query = query.where(matching_products(q, dialect, ProductModel.name, ProductModel.brand, ProductModel.barcode))
    if category:
        query = query.where(ProductModel.categories.ilike(f"%|{category}|%"))
    query = query.order_by(folded(ProductModel.name, dialect), ProductModel.barcode) if q and q.strip() else query.order_by(desc(ProductModel.lookup_count), desc(ProductModel.updated_at), ProductModel.barcode)
    result = await db.execute(query.offset(offset).limit(limit))
    return [_out(p) for p in result.scalars().all()]


def _identified_name(name, barcode):
    return and_(
        func.trim(name) != "",
        func.trim(name) != barcode,
        func.lower(func.trim(name)).not_in(UNKNOWN_PRODUCT_NAMES),
    )


@router.get("/browse", response_model=list[BrowseProductOut])
async def browse_products(
    city: str | None = Query(None, max_length=130, pattern=REGION_PATTERN),
    q: str = Query("", max_length=100),
    limit: int = Query(40, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """Global metadata, local current prices first, alphabetical within each group."""
    dialect = db.get_bind().dialect.name
    # Legacy community entries may predate the shared product table. Keep their
    # identified metadata discoverable nationally, without exposing their prices.
    identified = _identified_name(ProductModel.name, ProductModel.barcode)
    has_catalog_product = select(ProductModel.barcode).where(
        ProductModel.barcode == PriceModel.barcode, identified,
    ).exists()
    legacy_names = select(PriceModel.barcode).where(
        _identified_name(PriceModel.product_name, PriceModel.barcode)
    ).group_by(PriceModel.barcode).having(func.count(func.distinct(func.lower(func.trim(PriceModel.product_name)))) == 1)
    legacy = select(
        PriceModel.barcode, PriceModel.product_name.label("name"), PriceModel.brand,
        PriceModel.image_url, PriceModel.created_at.label("updated_at"),
        func.row_number().over(
            partition_by=PriceModel.barcode,
            order_by=(PriceModel.created_at.desc(), PriceModel.id.desc()),
        ).label("position"),
    ).where(
        PriceModel.barcode.is_not(None), PriceModel.barcode != "",
        PriceModel.barcode != "0000000000000", PriceModel.barcode.in_(legacy_names),
        _identified_name(PriceModel.product_name, PriceModel.barcode),
        ~has_catalog_product,
    ).subquery()
    catalog = union_all(
        select(ProductModel.barcode, ProductModel.name, ProductModel.brand,
               ProductModel.image_url, ProductModel.updated_at).where(identified),
        select(legacy.c.barcode, legacy.c.name, legacy.c.brand,
               legacy.c.image_url, legacy.c.updated_at).where(legacy.c.position == 1),
    ).subquery()

    # Match only verified stores in the selected municipality. Without a city
    # we intentionally return metadata only, never nationwide price comparisons.
    latest = select(
        PriceModel.barcode, PriceModel.price, PriceModel.supermarket,
        PriceModel.image_url, PriceModel.created_at, PriceModel.id,
        func.row_number().over(
            partition_by=(PriceModel.barcode, PriceModel.supermarket_id),
            order_by=(PriceModel.created_at.desc(), PriceModel.id.desc()),
        ).label("position"),
    ).where(
        PriceModel.barcode.is_not(None), PriceModel.barcode != "",
        price_region(city) if city else false(),
    ).subquery()
    best = select(
        latest.c.barcode, latest.c.price, latest.c.supermarket, latest.c.image_url,
        func.row_number().over(
            partition_by=latest.c.barcode,
            order_by=(latest.c.price, latest.c.created_at.desc(), latest.c.id.desc()),
        ).label("position"),
    ).where(latest.c.position == 1, latest.c.price > 0).subquery()
    query = select(
        catalog, best.c.price.label("best_price"), best.c.supermarket,
        best.c.image_url.label("price_image_url"),
    ).outerjoin(best, and_(best.c.barcode == catalog.c.barcode, best.c.position == 1))
    if q.strip():
        query = query.where(matching_products(q, dialect, catalog.c.name, catalog.c.brand, catalog.c.barcode))
    query = query.order_by(
        case((best.c.price.is_(None), 1), else_=0),
        folded(catalog.c.name, dialect),
        catalog.c.barcode,
    ).offset(offset).limit(limit)
    rows = (await db.execute(query)).all()
    return [
        BrowseProductOut(
            barcode=row.barcode, name=row.name, brand=row.brand,
            image_url=safe_image_url(row.image_url) or safe_image_url(row.price_image_url),
            best_price=row.best_price, supermarket=row.supermarket, updated_at=row.updated_at,
        )
        for row in rows
    ]


@router.post("/", response_model=ProductOut)
async def save_product(
    body: ProductUpsert,
    db: AsyncSession = Depends(get_db),
    current_user: UserModel = Depends(get_current_user),
):
    del current_user
    product = await _save_product(
        db, body.barcode, body.name, body.brand, None,
        body.categories, source="community",
    )
    await db.commit()
    await db.refresh(product)
    return _out(product)


@router.get("/{barcode}", response_model=ProductOut)
async def get_product(barcode: str, db: AsyncSession = Depends(get_db), city: str | None = Query(None, pattern=REGION_PATTERN)):
    result = await db.execute(select(ProductModel).where(ProductModel.barcode == barcode))
    cached = result.scalar_one_or_none()
    if cached and is_identified_product_name(cached.name, barcode):
        cached.lookup_count += 1
        await db.commit()
        prices = await db.execute(select(PriceModel.price, PriceModel.supermarket).where(PriceModel.barcode == barcode, price_region(city) if city else false()))
        rows = prices.all()
        avg = round(sum(row[0] for row in rows) / len(rows), 2) if rows else None
        return _out(cached, avg, rows[0][1] if rows else None)

    # Only a consistent legacy identity may seed the catalogue. A placeholder
    # code shared by different products must never become a single product.
    if not barcode.strip() or set(barcode.strip()) == {"0"}:
        raise HTTPException(404, "Produto não encontrado")
    names = (await db.execute(select(func.distinct(func.lower(func.trim(PriceModel.product_name))))
        .where(PriceModel.barcode == barcode))).scalars().all()
    if len({n for n in names if is_identified_product_name(n, barcode)}) > 1:
        raise HTTPException(409, "Código de produto em revisão.")
    result = await db.execute(
        select(PriceModel).where(
            PriceModel.barcode == barcode,
            func.trim(PriceModel.product_name) != "",
            func.trim(PriceModel.product_name) != barcode,
            func.lower(func.trim(PriceModel.product_name)).not_in(UNKNOWN_PRODUCT_NAMES),
        ).order_by(desc(PriceModel.created_at)).limit(1)
    )
    local = result.scalar_one_or_none()
    if local:
        prices = await db.execute(select(PriceModel.price, PriceModel.supermarket).where(PriceModel.barcode == barcode, price_region(city) if city else false()))
        rows = prices.all()
        avg = round(sum(row[0] for row in rows) / len(rows), 2) if rows else None
        product = await _save_product(
            db, barcode, local.product_name, local.brand, local.image_url,
            source="community",
        )
        product.lookup_count += 1
        await db.commit()
        await db.refresh(product)
        return _out(product, avg, rows[0][1] if rows else None)

    # Release the database connection before slow network calls.
    await db.rollback()
    # External lookups are the slow path. Cache successful results for future users.
    product_data = None
    async with httpx.AsyncClient(timeout=6.0, headers={"User-Agent": OFF_USER_AGENT}) as client:
        product_data = await lookup_free_product(client, barcode)

        if product_data is None and settings.cosmos_api_token:
            try:
                response = await client.get(
                    f"{settings.cosmos_api_url}/{barcode}",
                    headers={"X-Cosmos-Token": settings.cosmos_api_token},
                )
                if response.status_code == 200:
                    data = response.json()
                    name = data.get("description")
                    if is_identified_product_name(name, barcode):
                        product_data = {
                            "name": name, "brand": data.get("brand"),
                            "image_url": data.get("thumbnail"), "categories": [],
                            "source": "cosmos", "license": None,
                        }
            except Exception as exc:
                logger.info("Cosmos lookup failed")

        if product_data is None and settings.go_upc_api_key:
            try:
                response = await client.get(
                    f"https://go-upc.com/api/v1/code/{barcode}",
                    headers={"Authorization": f"Bearer {settings.go_upc_api_key}"},
                )
                if response.status_code == 200:
                    data = response.json()
                    product = data.get("product") or {}
                    name = product.get("name")
                    if is_identified_product_name(name, barcode):
                        product_data = {
                            "name": name, "brand": product.get("brand"),
                            "image_url": product.get("imageUrl"), "categories": [],
                            "source": "go-upc", "license": None,
                        }
            except Exception as exc:
                logger.info("Go-UPC lookup failed")

    if product_data:
        product = await _save_product(
            db, barcode, product_data["name"], product_data["brand"],
            product_data["image_url"], product_data["categories"],
            product_data["source"], product_data["license"],
        )
        product.lookup_count += 1
        await db.commit()
        await db.refresh(product)
        return _out(product)

    raise HTTPException(status_code=404, detail="Produto não encontrado")
