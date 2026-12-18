"""Bounded, restart-safe catalog seeding from public product-list APIs.

One page per due cycle, no bulk download, no per-product external requests.
The persistent budget is shared by scheduler and CLI. Run from backend/:
python -m scripts.sync_product_catalog
"""
import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.infrastructure.database.models import (
    ProductCatalogImportBudget, ProductCatalogSyncState, ProductModel,
)
from app.core.infrastructure.database.session import AsyncSessionLocal
from app.core.infrastructure.product_lookup import _valid_gtin

logger = logging.getLogger("taquanto.catalog_import")
OFF_SEARCH_URL = "https://world.openfoodfacts.org/api/v2/search"
PRODBR_SEARCH_URL = "https://prodbr.thenorian.com/api/v1/products"
OFF_LICENSE = "ODbL/DbCL; images CC BY-SA"
PRODBR_LICENSE = "ODbL"
REVISIT_AFTER = timedelta(days=30)

# IDs from the public ProdBR categories endpoint (exact product categories).
# Each configured OFF category is paired with ProdBR when an exact match exists.
PRODBR_CATEGORIES = {
    "en:rice": "a8d8d0c5-0c80-4e61-8627-b880ad2cf906",
    "en:beans": "7de2c7c0-6daa-4b42-b935-9ff749bc325b",
    "en:sugars": "118bbfaa-41e0-4829-993d-42d80f6ad0ea",
    "en:coffee": "4d5d90a4-df81-40ea-95bb-aeb36e4d6493",
    "en:milks": "9ba227ed-1da1-4a4a-801f-87ea9241def3",
    "en:wheat-flours": "6c870734-0d0a-4054-ba2b-08bbe5777c80",
    "en:margarines": "c4894183-5b8c-4254-aa4b-ada944e5bf63",
    "en:powdered-milks": "967d74cf-4f64-48e1-91dd-9650973f8cbb",
}


@dataclass(frozen=True)
class ImportJob:
    source: str
    query: str
    country: str

    def key(self, page_size: int) -> str:
        return f"{self.source}:{self.country}:{page_size}:{self.query}"


@dataclass(frozen=True)
class ImportClaim:
    month: str
    job: ImportJob
    page: int
    page_size: int


def utc_now() -> datetime:
    # Existing schema uses naive UTC datetimes.
    return datetime.now(timezone.utc).replace(tzinfo=None)


def get_jobs() -> list[ImportJob]:
    country = settings.product_catalog_country.strip().lower()
    jobs = []
    categories = dict.fromkeys(
        category.strip().lower() for category in settings.product_catalog_categories.split(",")
        if category.strip()
    )
    for category in categories:
        jobs.append(ImportJob("openfoodfacts", category, country))
        if country == "en:brazil" and settings.product_catalog_prodbr_enabled and category in PRODBR_CATEGORIES:
            jobs.append(ImportJob("prodbr", PRODBR_CATEGORIES[category], country))
    return jobs


def _page_size() -> int:
    return min(50, max(1, settings.product_catalog_page_size))


def _monthly_limit() -> int:
    # Keep a hard upper bound while running on the free tier.
    return min(3000, max(0, settings.product_catalog_monthly_row_limit))


def _storage_limit_bytes() -> int:
    # Supabase's free database size quota is 500 MB; reserve at least 200 MB
    # for actual shopping activity, indexes, other tables, etc.
    return min(300, max(0, settings.product_catalog_db_size_limit_mb)) * 1_000_000


def _insert(db: AsyncSession, model):
    dialect = db.get_bind().dialect.name
    if dialect == "postgresql":
        return pg_insert(model)
    if dialect == "sqlite":
        return sqlite_insert(model)
    raise RuntimeError(f"Unsupported catalog database dialect: {dialect}")


async def database_size_bytes(db: AsyncSession) -> int:
    dialect = db.get_bind().dialect.name
    if dialect == "postgresql":
        return int(await db.scalar(text("SELECT pg_database_size(current_database())")))
    if dialect == "sqlite":
        pages = await db.scalar(text("PRAGMA page_count"))
        size = await db.scalar(text("PRAGMA page_size"))
        return int(pages) * int(size)
    raise RuntimeError("Database size could not be measured")


async def claim_batch(now: datetime | None = None) -> ImportClaim | None:
    """Reserve one page before any provider request; commit and release connection.

    The month row is locked in PostgreSQL, so restarts/concurrent workers/CLI
    cannot each reserve a page for the same due cycle. Failed requests still
    count as reserved capacity, deliberately avoiding retry storms.
    """
    now = now or utc_now()
    month = now.strftime("%Y-%m")
    jobs = get_jobs()
    page_size = _page_size()
    if not jobs or _monthly_limit() < page_size or not settings.product_catalog_sync_enabled:
        return None

    async with AsyncSessionLocal.begin() as db:
        await db.execute(
            _insert(db, ProductCatalogImportBudget)
            .values(month=month, reserved_rows=0, created_rows=0, enriched_rows=0, next_job_index=0)
            .on_conflict_do_nothing(index_elements=["month"])
        )
        budget = await db.get(ProductCatalogImportBudget, month, with_for_update=True)
        if budget.last_run_at and now - budget.last_run_at < timedelta(
            seconds=max(3600, settings.product_catalog_sync_interval_seconds)
        ):
            logger.info("catalog skipped: interval not elapsed")
            return None
        if budget.reserved_rows + page_size > _monthly_limit():
            logger.info("catalog paused: monthly budget month=%s reserved=%s", month, budget.reserved_rows)
            return None
        size = await database_size_bytes(db)
        if size >= _storage_limit_bytes():
            logger.warning("catalog paused: database size bytes=%s threshold=%s", size, _storage_limit_bytes())
            return None

        keys = [job.key(page_size) for job in jobs]
        result = await db.execute(
            select(ProductCatalogSyncState).where(ProductCatalogSyncState.category.in_(keys))
        )
        states = {state.category: state for state in result.scalars().all()}
        for offset in range(len(jobs)):
            index = (budget.next_job_index + offset) % len(jobs)
            job = jobs[index]
            state = states.get(job.key(page_size))
            if state and state.next_page == 0 and state.last_synced_at and now - state.last_synced_at < REVISIT_AFTER:
                continue
            page = max(1, state.next_page) if state else 1
            budget.reserved_rows += page_size
            budget.last_run_at = now
            budget.next_job_index = (index + 1) % len(jobs)
            logger.info(
                "catalog reservation month=%s source=%s category=%s page=%s reserved=%s/%s size_bytes=%s",
                month, job.source, job.query, page, budget.reserved_rows, _monthly_limit(), size,
            )
            return ImportClaim(month, job, page, page_size)
        logger.info("catalog skipped: configured categories exhausted; revisit after %s days", REVISIT_AFTER.days)
        return None


def _clean_text(value, max_chars: int) -> str | None:
    return value.strip()[:max_chars] if isinstance(value, str) and value.strip() else None


def _barcode(value) -> str | None:
    value = str(value or "").strip()
    return value if _valid_gtin(value) and int(value) > 0 else None


def _categories(values: list[str]) -> str:
    tags = [value.strip()[:120].replace("|", "") for value in values[:20] if isinstance(value, str) and value.strip()]
    return "|" + "|".join(dict.fromkeys(tags)) + "|"


def _image_url(value) -> str | None:
    value = _clean_text(value, 2048)
    return value if value and value.startswith(("https://", "http://")) else None


async def fetch_page(client: httpx.AsyncClient, claim: ImportClaim) -> tuple[list[dict], bool]:
    """Return normalized records and whether another upstream page may exist."""
    job = claim.job
    if job.source == "openfoodfacts":
        response = await client.get(OFF_SEARCH_URL, params={
            "categories_tags_en": job.query.removeprefix("en:"),
            "countries_tags_en": job.country.removeprefix("en:"),
            "page": claim.page,
            "page_size": claim.page_size,
            "fields": "code,product_name,product_name_pt,brands,image_front_small_url,image_url,categories_tags,countries_tags",
            "sort_by": "unique_scans_n",
        })
        response.raise_for_status()
        payload = response.json()
        items = payload["products"]
        records = []
        for item in items[:claim.page_size]:
            # Reject records missing the country even if the upstream filter is misapplied.
            if job.country not in (item.get("countries_tags") or []):
                continue
            barcode = _barcode(item.get("code"))
            name = _clean_text(item.get("product_name_pt"), 255) or _clean_text(item.get("product_name"), 255)
            if not barcode or not name:
                continue
            records.append({
                "barcode": barcode, "name": name, "brand": _clean_text(item.get("brands"), 255),
                "image_url": _image_url(item.get("image_front_small_url")) or _image_url(item.get("image_url")),
                "categories": _categories(item.get("categories_tags") or [job.query]),
                "source": job.source, "source_license": OFF_LICENSE,
            })
        return records, len(items) >= claim.page_size

    response = await client.get(PRODBR_SEARCH_URL, params={
        "category_id": job.query, "limit": claim.page_size,
        "offset": (claim.page - 1) * claim.page_size, "order": "name",
    })
    response.raise_for_status()
    payload = response.json()
    items = payload["items"]
    records = []
    for item in items[:claim.page_size]:
        category = item.get("category") or {}
        if category.get("id") != job.query:
            continue
        # One valid barcode per listed product keeps the number of writes bounded.
        # Other packaging variants remain available through the regular scan lookup.
        barcode = next((code for entry in item.get("barcodes") or []
                        if isinstance(entry, dict) and (code := _barcode(entry.get("barcode")))), None)
        name = _clean_text(item.get("name"), 255)
        if not barcode or not name:
            continue
        records.append({
            "barcode": barcode, "name": name, "brand": _clean_text(item.get("brand"), 255),
            "image_url": None, "categories": _categories([category.get("path")]),
            "source": job.source, "source_license": PRODBR_LICENSE,
        })
    return records, len(items) >= claim.page_size


async def save_page(claim: ImportClaim, records: list[dict], has_more: bool) -> int:
    """One batched lookup/insert, and write only records with actual changes."""
    unique = {record["barcode"]: record for record in records[:claim.page_size]}
    async with AsyncSessionLocal.begin() as db:
        budget = await db.get(ProductCatalogImportBudget, claim.month, with_for_update=True)
        if await database_size_bytes(db) >= _storage_limit_bytes():
            logger.warning("catalog paused before write: database size guard")
            return 0
        existing = {}
        if unique:
            result = await db.execute(
                select(ProductModel).where(ProductModel.barcode.in_(list(unique)))
            )
            existing = {row.barcode: row for row in result.scalars().all()}
        new_rows = []
        enriched = 0
        for barcode, record in unique.items():
            row = existing.get(barcode)
            if row is None:
                new_rows.append(record)
                continue
            # Do not overwrite community data or mix different source licenses.
            if row.source != record["source"]:
                continue
            changed = False
            for field in ("brand", "image_url"):
                if not getattr(row, field) and record[field]:
                    setattr(row, field, record[field])
                    changed = True
            if not row.categories or row.categories == "||":
                if record["categories"] != "||":
                    row.categories = record["categories"]
                    changed = True
            if changed:
                enriched += 1

        created = 0
        if new_rows:
            inserted = await db.execute(
                _insert(db, ProductModel).values(new_rows)
                .on_conflict_do_nothing(index_elements=["barcode"])
                .returning(ProductModel.barcode)
            )
            created = len(inserted.scalars().all())
        budget.created_rows += created
        budget.enriched_rows += enriched

        key = claim.job.key(claim.page_size)
        state = await db.get(ProductCatalogSyncState, key)
        if state is None:
            state = ProductCatalogSyncState(category=key)
            db.add(state)
        # Zero marks an exhausted category; retry it no more frequently than every 30 days.
        state.next_page = claim.page + 1 if has_more else 0
        state.last_synced_at = utc_now()
        logger.info(
            "catalog page source=%s category=%s valid=%s inserted=%s enriched=%s unchanged=%s",
            claim.job.source, claim.job.query, len(unique), created, enriched, len(unique) - created - enriched,
        )
        return created + enriched


async def sync_product_catalog_once() -> int:
    claim = await claim_batch()
    if claim is None:
        return 0
    headers = {"User-Agent": f"TaQuanto/1.0 ({settings.taquanto_contact_url})"}
    # No open database session during the network request.
    async with httpx.AsyncClient(timeout=15.0, headers=headers) as client:
        records, has_more = await fetch_page(client, claim)
    return await save_page(claim, records, has_more)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(sync_product_catalog_once())
