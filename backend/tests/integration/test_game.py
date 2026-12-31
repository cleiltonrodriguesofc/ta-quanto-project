import base64
import io
import pytest
from PIL import Image
from tests.conftest import _register_user, _post_price_with_test_store
import pytest_asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import StaticPool
from app.core.infrastructure.database.session import Base

@pytest_asyncio.fixture
async def engine():
    # Isolate new scenario records from the legacy session-scoped test engine.
    engine = create_async_engine('sqlite+aiosqlite:///:memory:', poolclass=StaticPool)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield engine
    finally:
        await engine.dispose()

@pytest.mark.asyncio
async def test_rewards_missions_ranking_invites_and_views(client):
    a = await _register_user(client, "game-a@example.com")
    b = await _register_user(client, "game-b@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    hb = {"Authorization": "Bearer " + b["access_token"]}
    prefix = "/api/v1/game"
    assert (await client.get(prefix + "/me")).status_code in (401, 403)
    async def summary(headers):
        r = await client.get(prefix + "/me", headers=headers)
        assert r.status_code == 200, r.text
        return r.json()
    assert not (await summary(ha))["ranking"]
    payload = {"product_name": "Arroz piloto", "barcode": "7897654321123", "price": 10, "supermarket": "Mercado piloto gamificação"}
    for _ in range(2):
        r = await _post_price_with_test_store(client, json=payload, headers=ha)
        assert r.status_code == 201, r.text
    assert (await summary(ha))["xp"] == 25
    for i in range(4):
        r = await _post_price_with_test_store(client, json={**payload, "supermarket": "Mercado teste G" + str(i)}, headers=ha)
        assert r.status_code == 201, r.text
    s = await summary(ha)
    assert s["xp"] == 115
    assert s["missions"][0]["progress"] == 5
    assert s["leaders"] == []
    for h in (ha, hb):
        assert (await client.put(prefix + "/preferences", json={"ranking": True, "count_views": True}, headers=h)).status_code == 200
    r = await client.post(prefix + "/watch", json={"barcode": payload["barcode"]}, headers=hb)
    assert r.status_code == 200
    assert (await summary(hb))["watches"][0]["baseline"] == 10
    for _ in range(2):
        assert (await client.post(prefix + "/view", json={"barcode": payload["barcode"]}, headers=hb)).status_code == 200
    assert (await summary(ha))["impact"]["views_30d"] == 1
    assert (await _post_price_with_test_store(client, json=payload, headers=hb)).status_code == 201
    assert (await summary(ha))["impact"]["confirmations_received"] == 1
    assert (await summary(hb))["xp"] == 5
    for row in (await summary(hb))["leaders"]:
        assert set(row) == {"alias", "xp", "me"}
    assert (await _post_price_with_test_store(client, json={**payload, "price": 8}, headers=ha)).status_code == 201
    assert (await summary(hb))["watches"][0]["current"] == 8
    code = (await client.post(prefix + "/room", json={}, headers=ha)).json()["code"]
    assert (await client.post(prefix + "/room", json={"code": code}, headers=hb)).status_code == 200
    assert (await summary(hb))["room"]["members"] == 2
    assert (await client.put(prefix + "/preferences", json={"ranking": False, "count_views": False}, headers=hb)).status_code == 200
    assert (await summary(ha))["impact"]["views_30d"] == 0
    alias_b = (await summary(hb))["alias"]
    assert all(row["alias"] != alias_b for row in (await summary(ha))["leaders"])
    assert (await client.delete(prefix + "/room", headers=hb)).status_code == 200
    assert (await summary(hb))["room"] is None
    assert (await client.delete(prefix + "/watch/" + payload["barcode"], headers=hb)).status_code == 200
    assert (await summary(hb))["watches"] == []

@pytest.mark.asyncio
async def test_avatar_private_validated_and_replaceable(client):
    a = await _register_user(client, "game-avatar@example.com")
    b = await _register_user(client, "game-avatar-other@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    hb = {"Authorization": "Bearer " + b["access_token"]}
    me = (await client.get("/api/v1/users/me", headers=ha)).json()
    img = io.BytesIO()
    Image.new("RGB", (64, 64), "blue").save(img, format="PNG")
    data = {"image": base64.b64encode(img.getvalue()).decode(), "expected_user_id": me["id"]}
    assert (await client.post("/api/v1/users/me/avatar", headers=hb, json=data)).status_code == 409
    assert (await client.post("/api/v1/users/me/avatar", headers=ha, json={**data, "image": "!!!!"})).status_code == 422
    r = await client.post("/api/v1/users/me/avatar", headers=ha, json=data)
    assert r.status_code == 200, r.text
    assert r.json()["avatar_url"].startswith("data:image/jpeg;base64,")
    assert (await client.get("/api/v1/users/me", headers=hb)).json()["avatar_url"] is None
    assert (await client.put("/api/v1/users/me", headers=ha, json={"avatar_url": "avatar1"})).status_code == 200
    assert (await client.get("/api/v1/users/me", headers=ha)).json()["avatar_url"] == "avatar1"

@pytest.mark.asyncio
async def test_store_dedup_and_daily_xp_cap(client):
    auth = await _register_user(client, "game-cap@example.com")
    headers = {"Authorization": "Bearer " + auth["access_token"]}
    store = {"name": "Mercado Teste", "address": "Rua Teste 100", "city_name": "Teste legado", "state_code": "MA"}
    a = await client.post("/api/v1/supermarkets/", headers=headers, json=store)
    b = await client.post("/api/v1/supermarkets/", headers=headers, json={**store, "name": " MERCADO TESTE ", "address": "rua teste 100"})
    assert a.status_code == b.status_code == 201
    assert a.json()["id"] == b.json()["id"]
    for n in range(8):
        r = await _post_price_with_test_store(client, headers=headers, json={
            "product_name": "Produto cap " + str(n), "barcode": "78999990000" + str(n).zfill(2),
            "supermarket": "Mercado Teste", "price": 10})
        assert r.status_code == 201, r.text
    r = await client.get("/api/v1/game/me", headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["xp"] == 300  # 150 base cap + 50 price mission + 100 discovery mission
    assert r.json()["impact"]["stores"] == 1
