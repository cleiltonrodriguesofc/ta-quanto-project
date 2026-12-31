import asyncio
import logging
import time
from datetime import datetime, timezone

from fastapi import FastAPI, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select, text

from app.config import settings
from app.core.presentation.routers import web_portal, activity, shopping
from app.core.infrastructure.push_notifications import push_loop
from scripts.sync_product_catalog import sync_product_catalog_once

from app.core.presentation.routers import packaging_ocr, auth, google_auth, prices, products, users, supermarkets, basket, game, notifications
from app.core.infrastructure.database.session import engine, AsyncSessionLocal
from app.core.infrastructure.database.models import Base, SupermarketModel, RefreshTokenModel

logger = logging.getLogger("taquanto.heartbeat")

# Registra o instante em que o processo subiu (para calcular uptime)
_PROCESS_START = time.monotonic()

# Intervalo do heartbeat: 10 min.
# - Supabase free pausa após 7 dias sem acesso → 10 min é mais que suficiente.
# - UptimeRobot pingando /health a cada 5 min já resolve o Render;
#   este heartbeat é o plano B para quando o Render estiver acordado
#   mas sem tráfego externo por um período longo.
# - SELECT 1 usa <1KB de memória e <0.1ms de CPU → impacto zero no limite
#   de compute do Supabase free (500 horas/mês).
_DB_HEARTBEAT_INTERVAL_SECONDS = 10 * 60  # 10 minutos
# Cache em memória: evita bater no banco a cada ping externo do /health.
# O Supabase Free Tier exige acesso REAL ao disco (query ORM) — SELECT 1
# pode ser interceptado pelo Supavisor sem tocar o banco.
_DB_LAST_PING_TS: float = 0.0
_DB_PING_CACHE_TTL: float = 24 * 60 * 60  # 24 horas

_heartbeat_task: asyncio.Task | None = None
_product_catalog_task: asyncio.Task | None = None
_push_task: asyncio.Task | None = None


async def _ping_db_real() -> None:
    """Executa uma query ORM real na tabela supermarkets.

    Diferente de SELECT 1, esta query bate no disco do Supabase,
    impedindo a pausa automática do projeto Free Tier.
    """
    async with AsyncSessionLocal() as session:
        await session.execute(select(SupermarketModel).limit(1))


async def _db_heartbeat_loop() -> None:
    """Loop assíncrono que faz um ping periódico real no banco.

    Roda como asyncio.Task — sem thread extra, sem conexão persistente.
    Usa query ORM em tabela concreta (não SELECT 1) para garantir que
    o Supabase Free Tier registre atividade real e não pause o projeto.
    """
    global _DB_LAST_PING_TS
    while True:
        await asyncio.sleep(_DB_HEARTBEAT_INTERVAL_SECONDS)
        try:
            await _ping_db_real()
            _DB_LAST_PING_TS = time.monotonic()
            logger.debug("[DB Heartbeat] ping ok (query ORM real)")
        except asyncio.CancelledError:
            # Servidor encerrando — sai limpo
            raise
        except Exception:
            # Não deixa o loop morrer por falha pontual de rede
            logger.warning("[DB Heartbeat] database connection failed")


async def _product_catalog_sync_loop() -> None:
    """Periodically enrich the shared catalog while the FastAPI process is running."""
    await asyncio.sleep(max(0, settings.product_catalog_sync_start_delay_seconds))
    interval = max(3600, settings.product_catalog_sync_interval_seconds)
    while True:
        try:
            logger.info("[Product Catalog] scheduled sync starting")
            imported = await sync_product_catalog_once()
            logger.info("[Product Catalog] scheduled sync finished; changed=%s", imported)
        except asyncio.CancelledError:
            raise
        except Exception:
            logging.getLogger("taquanto.catalog_scheduler").exception(
                "[Product Catalog] sync failed; retrying sooner"
            )
            await asyncio.sleep(max(60, settings.product_catalog_sync_retry_seconds))
        else:
            await asyncio.sleep(interval)


app = FastAPI(
    title="TaQuanto? API",
    description="Backend da plataforma TaQuanto? — comparação de preços de supermercado.",
    version="1.0.0",
    docs_url="/docs" if settings.api_docs_enabled else None,
    redoc_url="/redoc" if settings.api_docs_enabled else None,
    openapi_url="/openapi.json" if settings.api_docs_enabled else None,
)

# CORS is for browser clients; native APK requests do not require it.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in settings.cors_allowed_origins.split(",")
                   if origin.strip() and origin.strip() != "*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Bypass-Tunnel-Reminder"],
)

# Routers
app.include_router(auth.router)
app.include_router(google_auth.router)
app.include_router(packaging_ocr.router)
app.include_router(prices.router)
app.include_router(products.router)
app.include_router(users.router)
app.include_router(supermarkets.router)
app.include_router(basket.router)
app.include_router(game.router)
app.include_router(notifications.router)
app.include_router(activity.router)
app.include_router(web_portal.router)
app.include_router(shopping.router)


@app.on_event("startup")
async def on_startup() -> None:
    """Cria as tabelas e inicia o heartbeat do banco."""
    global _heartbeat_task, _product_catalog_task, _push_task

    # Garante que o schema existe
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if conn.dialect.name == "postgresql":
            await conn.execute(text("ALTER TABLE saved_baskets ADD COLUMN IF NOT EXISTS city_key varchar(130)"))
            await conn.execute(text("ALTER TABLE supermarkets ADD COLUMN IF NOT EXISTS city_key varchar(130)"))
            await conn.execute(text("ALTER TABLE supermarkets ADD COLUMN IF NOT EXISTS city_name varchar(120)"))
            await conn.execute(text("ALTER TABLE supermarkets ADD COLUMN IF NOT EXISTS state_code varchar(2)"))
            await conn.execute(text("ALTER TABLE supermarkets ADD COLUMN IF NOT EXISTS municipality_code varchar(7)"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_supermarkets_municipality_code ON supermarkets (municipality_code)"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_supermarkets_city_key ON supermarkets (city_key)"))
            for table in ("shopping_quotes", "shopping_purchases", "game_events", "game_preferences", "game_watches", "game_views", "push_subscriptions", "push_watch_states", "push_tickets", "user_presence", "admin_web_sessions", "user_feedback", "osm_supermarket_sources", "price_contributions", "municipality_cache"):
                await conn.execute(text(f'ALTER TABLE {table} ENABLE ROW LEVEL SECURITY'))

    # Upgrade historical plaintext refresh tokens without invalidating accounts.
    # Future writes already store digests; process small batches and never log tokens.
    async with AsyncSessionLocal() as db:
        while True:
            rows = (await db.execute(select(RefreshTokenModel).where(
                ~RefreshTokenModel.token.startswith("sha256:")
            ).limit(500).with_for_update())).scalars().all()
            if not rows:
                break
            for row in rows:
                row.token = auth.refresh_digest(row.token)
            await db.commit()

    # Inicia o heartbeat em background (não bloqueia o startup)
    _heartbeat_task = asyncio.create_task(
        _db_heartbeat_loop(),
        name="db-heartbeat",
    )
    logger.info(
        "[DB Heartbeat] iniciado — intervalo: %ds", _DB_HEARTBEAT_INTERVAL_SECONDS
    )

    if settings.push_notifications_enabled:
        _push_task = asyncio.create_task(push_loop(), name="push-notifications")

    if settings.product_catalog_sync_enabled:
        _product_catalog_task = asyncio.create_task(
            _product_catalog_sync_loop(),
            name="product-catalog-sync",
        )
        logger.info(
            "[Product Catalog] scheduler started; first run in %ds, interval %ds",
            max(0, settings.product_catalog_sync_start_delay_seconds),
            max(3600, settings.product_catalog_sync_interval_seconds),
        )


@app.on_event("shutdown")
async def on_shutdown() -> None:
    """Cancela o heartbeat limpo ao encerrar o servidor."""
    global _heartbeat_task, _product_catalog_task, _push_task
    if _heartbeat_task and not _heartbeat_task.done():
        _heartbeat_task.cancel()
        try:
            await _heartbeat_task
        except asyncio.CancelledError:
            pass
    if _product_catalog_task and not _product_catalog_task.done():
        _product_catalog_task.cancel()
        try:
            await _product_catalog_task
        except asyncio.CancelledError:
            pass
    logger.info("[Product Catalog] scheduler stopped.")
    if _push_task and not _push_task.done():
        _push_task.cancel()
        try:
            await _push_task
        except asyncio.CancelledError:
            pass
    logger.info("[DB Heartbeat] encerrado.")



@app.api_route("/", methods=["GET", "HEAD"])
async def root():
    return {"status": "ok", "service": "taquanto-api"}


@app.api_route("/health", methods=["GET", "HEAD"])
async def health_check(response: Response):
    """
    Health check completo:
    - Verifica conectividade com o banco de dados (SELECT 1)
    - Mede a latência da query
    - Retorna uptime do processo e timestamp UTC
    - HTTP 200 se tudo ok, HTTP 503 se o DB estiver inacessível
    """
    global _DB_LAST_PING_TS
    db_ok = False
    db_latency_ms: float | None = None

    try:
        now = time.monotonic()
        cache_hit = (now - _DB_LAST_PING_TS) < _DB_PING_CACHE_TTL
        if cache_hit:
            # Banco foi confirmado recentemente — evita round-trip desnecessário
            db_ok = True
            db_latency_ms = 0.0
            logger.debug("[Health] ping servido do cache (%.0fh restantes)",
                         (_DB_PING_CACHE_TTL - (now - _DB_LAST_PING_TS)) / 3600)
        else:
            t0 = time.monotonic()
            await _ping_db_real()
            db_latency_ms = round((time.monotonic() - t0) * 1000, 2)
            _DB_LAST_PING_TS = time.monotonic()
            db_ok = True
    except Exception:
        logger.warning("[Health] database check failed")

    uptime_seconds = round(time.monotonic() - _PROCESS_START, 1)

    if not db_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return {
        "status": "ok" if db_ok else "degraded",
        "service": "taquanto-api",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "uptime_seconds": uptime_seconds,
        "database": {
            "connected": db_ok,
            "latency_ms": db_latency_ms,
        },
    }
