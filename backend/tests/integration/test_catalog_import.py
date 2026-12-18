"""Regression coverage for the bounded background catalog importer."""
from datetime import datetime, timedelta

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.infrastructure.database.models import (
    ProductCatalogImportBudget, ProductCatalogSyncState, ProductModel,
)
from app.core.infrastructure.database.session import Base
from scripts import sync_product_catalog as sync


@pytest_asyncio.fixture
async def catalog_db(monkeypatch):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(sync, "AsyncSessionLocal", sessions)
    for key, value in {
        "product_catalog_sync_enabled": True,
        "product_catalog_sync_interval_seconds": 21600,
        "product_catalog_page_size": 2,
        "product_catalog_monthly_row_limit": 4,
        "product_catalog_db_size_limit_mb": 300,
        "product_catalog_country": "en:brazil",
        "product_catalog_categories": "en:rice,en:beans",
        "product_catalog_prodbr_enabled": True,
    }.items():
        monkeypatch.setattr(sync.settings, key, value)
    yield sessions
    await engine.dispose()


@pytest.mark.asyncio
async def test_persistent_interval_and_monthly_budget(catalog_db):
    now = datetime(2026, 12, 1)
    first = await sync.claim_batch(now)
    assert first.job == sync.ImportJob("openfoodfacts", "en:rice", "en:brazil")
    assert await sync.claim_batch(now + timedelta(minutes=5)) is None
    second = await sync.claim_batch(now + timedelta(hours=6))
    assert second.job.source == "prodbr"
    assert await sync.claim_batch(now + timedelta(days=1)) is None
    async with catalog_db() as db:
        budget = await db.get(ProductCatalogImportBudget, "2026-12")
        assert budget.reserved_rows == 4
    assert await sync.claim_batch(datetime(2027, 1, 1)) is not None


@pytest.mark.asyncio
async def test_pauses_before_network_when_database_is_too_large(catalog_db, monkeypatch):
    async def size(_db):
        return 301_000_000
    monkeypatch.setattr(sync, "database_size_bytes", size)
    assert await sync.claim_batch(datetime(2026, 12, 1)) is None
    async with catalog_db() as db:
        assert (await db.get(ProductCatalogImportBudget, "2026-12")).reserved_rows == 0


@pytest.mark.asyncio
async def test_openfoodfacts_filters_brazil_and_bounded_page(catalog_db):
    claim = await sync.claim_batch(datetime(2026, 12, 1))
    def handler(request):
        assert request.url.params["categories_tags_en"] == "rice"
        assert request.url.params["countries_tags_en"] == "brazil"
        assert request.url.params["page_size"] == "2"
        return httpx.Response(200, json={"products": [
            {"code": "7893500020110", "product_name_pt": "Arroz Tio João",
             "brands": "Tio João", "countries_tags": ["en:brazil"]},
            {"code": "7896290300714", "product_name": "Foreign rice",
             "countries_tags": ["en:france"]},
        ]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        products, has_more = await sync.fetch_page(client, claim)
    assert has_more
    assert len(products) == 1
    assert products[0]["name"] == "Arroz Tio João"
    assert await sync.save_page(claim, products, has_more) == 1
    async with catalog_db() as db:
        assert (await db.get(ProductModel, "7893500020110")).source == "openfoodfacts"
        assert await db.get(ProductModel, "7896290300714") is None
        assert (await db.get(ProductCatalogSyncState, claim.job.key(2))).next_page == 2


@pytest.mark.asyncio
async def test_prodbr_uses_exact_category_and_one_barcode(catalog_db):
    await sync.claim_batch(datetime(2026, 12, 1))
    claim = await sync.claim_batch(datetime(2026, 12, 1, 6))
    def handler(request):
        assert request.url.params["category_id"] == sync.PRODBR_CATEGORIES["en:rice"]
        assert request.url.params["limit"] == "2"
        assert request.url.params["offset"] == "0"
        return httpx.Response(200, json={"items": [{
            "name": "Arroz",
            "brand": "Prato Fino",
            "category": {"id": claim.job.query, "path": "Mercearia > Arroz"},
            "barcodes": [{"barcode": "7896290300714"}, {"barcode": "7893500020110"}],
        }]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        products, has_more = await sync.fetch_page(client, claim)
    assert len(products) == 1 and products[0]["source"] == "prodbr"
    assert not has_more
    await sync.save_page(claim, products, has_more)
    async with catalog_db() as db:
        assert (await db.get(ProductCatalogSyncState, claim.job.key(2))).next_page == 0


def record(barcode, **kwargs):
    return dict(barcode=barcode, name="Imported name", brand="Brand", image_url=None,
                categories="|en:rice|", source="openfoodfacts", source_license=sync.OFF_LICENSE, **kwargs)


@pytest.mark.asyncio
async def test_duplicate_and_community_data_protection(catalog_db):
    claim = await sync.claim_batch(datetime(2026, 12, 1))
    async with catalog_db.begin() as db:
        db.add(ProductModel(barcode="7893500020110", name="Community original", source="community"))
        db.add(ProductModel(barcode="7896290300714", name="Original OFF", source="openfoodfacts"))
    products = [record("7893500020110"), record("7896290300714")]
    assert await sync.save_page(claim, products, True) == 1
    assert await sync.save_page(claim, products, True) == 0
    async with catalog_db() as db:
        community = await db.get(ProductModel, "7893500020110")
        assert community.name == "Community original" and community.brand is None
        off = await db.get(ProductModel, "7896290300714")
        assert off.name == "Original OFF" and off.brand == "Brand"
        rows = (await db.execute(select(ProductModel))).scalars().all()
        assert len(rows) == 2
        budget = await db.get(ProductCatalogImportBudget, claim.month)
        assert budget.created_rows == 0 and budget.enriched_rows == 1


@pytest.mark.asyncio
async def test_rechecks_storage_before_write(catalog_db, monkeypatch):
    claim = await sync.claim_batch(datetime(2026, 12, 1))
    async def size(_db):
        return 301_000_000
    monkeypatch.setattr(sync, "database_size_bytes", size)
    assert await sync.save_page(claim, [record("7893500020110")], False) == 0
    async with catalog_db() as db:
        assert await db.get(ProductModel, "7893500020110") is None
        budget = await db.get(ProductCatalogImportBudget, claim.month)
        assert budget.reserved_rows == 2 and budget.created_rows == 0


@pytest.mark.asyncio
async def test_exhausted_category_is_not_repeated_immediately(catalog_db, monkeypatch):
    monkeypatch.setattr(sync.settings, "product_catalog_categories", "en:rice")
    monkeypatch.setattr(sync.settings, "product_catalog_prodbr_enabled", False)
    monkeypatch.setattr(sync.settings, "product_catalog_monthly_row_limit", 3000)
    now = datetime(2026, 12, 1)
    monkeypatch.setattr(sync, "utc_now", lambda: now)
    claim = await sync.claim_batch(now)
    await sync.save_page(claim, [], False)
    assert await sync.claim_batch(now + timedelta(days=1)) is None
    assert (await sync.claim_batch(now + timedelta(days=30))).page == 1
