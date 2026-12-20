import pytest
import pytest_asyncio
from datetime import datetime, timedelta
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.pool import StaticPool
from app.core.infrastructure.database.session import Base
from app.core.infrastructure.database.models import PushSubscription, GameWatch, PriceModel, GameEvent
from app.core.infrastructure import push_notifications as push
from app.config import settings
from tests.conftest import _register_user

@pytest_asyncio.fixture
async def engine():
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield engine
    finally:
        await engine.dispose()

@pytest.mark.asyncio
async def test_opt_in_test_cooldown_and_disable(client, monkeypatch):
    monkeypatch.setattr(settings, "push_notifications_enabled", True)
    async def fake_send(*args):
        return True
    monkeypatch.setattr(push, "send_push", fake_send)
    a = await _register_user(client, "notify-a@example.com")
    b = await _register_user(client, "notify-b@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    hb = {"Authorization": "Bearer " + b["access_token"]}
    me = (await client.get("/api/v1/users/me", headers=ha)).json()
    prefix = "/api/v1/notifications"
    body = {"token": "ExpoPushToken[example-test-token-123]", "expected_user_id": me["id"],
            "price_alerts": True, "mission_alerts": True}
    assert (await client.get(prefix + "/me")).status_code in (401, 403)
    assert (await client.get(prefix + "/me", headers=ha)).json()["price_alerts"] is False
    assert (await client.put(prefix + "/me", headers=hb, json=body)).status_code == 409
    assert (await client.put(prefix + "/me", headers=ha, json={**body,"token":"invalid"})).status_code == 422
    assert (await client.put(prefix + "/me", headers=ha, json=body)).status_code == 200
    status = (await client.get(prefix + "/me", headers=ha)).json()
    assert status["price_alerts"] and status["mission_alerts"] and "token" not in status
    assert not (await client.get(prefix + "/me", headers=hb)).json()["price_alerts"]
    assert (await client.post(prefix + "/test", headers=ha)).status_code == 200
    assert (await client.post(prefix + "/test", headers=ha)).status_code == 429
    assert (await client.delete(prefix + "/me", headers=hb)).status_code == 200
    assert (await client.get(prefix + "/me", headers=ha)).json()["price_alerts"]
    assert (await client.delete(prefix + "/me", headers=ha)).status_code == 200
    assert (await client.post(prefix + "/test", headers=ha)).status_code == 409

@pytest.mark.asyncio
async def test_claim_deduplicates_price_and_mission_alerts(client, engine, monkeypatch):
    monkeypatch.setattr(settings, "push_notifications_enabled", True)
    a = await _register_user(client, "notify-digest@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    me = (await client.get("/api/v1/users/me", headers=ha)).json()
    token = "ExponentPushToken[example-digest-token-123]"
    response = await client.put("/api/v1/notifications/me", headers=ha, json={
        "token": token, "expected_user_id": me["id"], "price_alerts": True, "mission_alerts": True})
    assert response.status_code == 200, response.text
    now = datetime.utcnow() + timedelta(seconds=1)
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        db.add(GameWatch(user_id=me["id"], barcode="12345678", baseline=10, name="Arroz"))
        db.add(PriceModel(product_name="Arroz", barcode="12345678", supermarket="Loja", price=7, created_at=now))
        db.add(GameEvent(user_id=me["id"], key="mission:test", kind="mission", xp=50, created_at=now))
        await db.commit()
        sub = await db.get(PushSubscription, token)
        messages = await push.claim_alerts(db, sub, now)
        assert len(messages) == 2
        await db.commit()
        assert await push.claim_alerts(db, sub, now + timedelta(seconds=1)) == []
        await db.commit()
        assert await push.claim_alerts(db, sub, now + timedelta(days=1)) == []
