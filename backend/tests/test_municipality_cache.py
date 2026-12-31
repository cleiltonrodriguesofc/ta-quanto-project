from datetime import datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
import httpx
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker
from app.core.application import regions
from app.core.infrastructure.database.models import MunicipalityCacheModel


@pytest.mark.asyncio
async def test_persists_ibge_list_and_reuses_after_restart(engine, monkeypatch):
    factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(regions, "AsyncSessionLocal", factory)
    monkeypatch.setattr(regions, "_cache", {})
    response = MagicMock()
    response.json.return_value = [{"id":2111300,"nome":"São Luís"},{"id":2102325,"nome":"Buriticupu"}]
    client = AsyncMock()
    client.get.return_value = response
    manager = AsyncMock()
    manager.__aenter__.return_value = client
    monkeypatch.setattr(regions.httpx, "AsyncClient", lambda **kwargs: manager)
    rows = await regions.municipalities("MA")
    assert [row["id"] for row in rows] == ["2102325","2111300"]
    assert client.get.await_count == 1
    async with factory() as db:
        stored = await db.get(MunicipalityCacheModel,"MA")
        assert stored.rows == rows
        stored.fetched_at = datetime.utcnow() - timedelta(days=2)
        await db.commit()
    regions._cache.clear()
    client.get.side_effect = httpx.ConnectError("offline")
    assert await regions.municipalities("MA") == rows
    assert client.get.await_count == 2
    # A fresh persisted list survives another cold start without contacting IBGE.
    async with factory() as db:
        stored = await db.get(MunicipalityCacheModel,"MA")
        stored.fetched_at = datetime.utcnow()
        await db.commit()
    regions._cache.clear()
    assert await regions.municipalities("MA") == rows
    assert client.get.await_count == 2


@pytest.mark.asyncio
async def test_invalid_uf_does_not_query_ibge(monkeypatch):
    from fastapi import HTTPException
    mocked = AsyncMock()
    monkeypatch.setattr(regions, "_read_persisted", mocked)
    with pytest.raises(HTTPException) as exc:
        await regions.municipalities("XX")
    assert exc.value.status_code == 422
    mocked.assert_not_awaited()
