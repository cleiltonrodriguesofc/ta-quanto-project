"""
Testes de integração — Prices Router
Cobre: GET /prices, GET /prices/barcode/{barcode}, POST /prices (autenticado).
"""
import pytest
from httpx import AsyncClient
from tests.conftest import _register_user


@pytest.mark.asyncio
async def test_get_prices_empty(client: AsyncClient):
    """Lista de preços vazia no banco de teste limpo."""
    response = await client.get("/api/v1/prices/")
    assert response.status_code == 200
    assert response.json() == []


@pytest.mark.asyncio
async def test_register_price_unauthenticated(client: AsyncClient):
    """POST sem token deve retornar 401 ou 403 (HTTPBearer)."""
    response = await client.post("/api/v1/prices/", json={
        "product_name": "Feijão",
        "barcode": "7891234567890",
        "price": 8.90,
        "supermarket": "Extra",
    })
    assert response.status_code in (401, 403)


@pytest.mark.asyncio
async def test_register_price_authenticated(client: AsyncClient):
    """POST com token válido deve criar o preço e retornar 201."""
    tokens = await _register_user(client, "prices@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    response = await client.post("/api/v1/prices/", json={
        "product_name": "Feijão Carioca 1kg",
        "barcode": "7891234567890",
        "price": 8.90,
        "supermarket": "Extra",
        "brand": "Camil",
    }, headers=headers)

    assert response.status_code == 201
    data = response.json()
    assert data["product_name"] == "Feijão Carioca 1kg"
    assert data["price"] == 8.90
    assert data["supermarket"] == "Extra"
    assert data["barcode"] == "7891234567890"
    assert "id" in data
    assert "created_at" in data


@pytest.mark.asyncio
async def test_get_prices_after_register(client: AsyncClient):
    """Preço registrado deve aparecer na listagem geral."""
    tokens = await _register_user(client, "prices2@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    await client.post("/api/v1/prices/", json={
        "product_name": "Arroz 5kg",
        "barcode": "7890000000001",
        "price": 24.90,
        "supermarket": "Carrefour",
    }, headers=headers)

    response = await client.get("/api/v1/prices/")
    assert response.status_code == 200
    prices = response.json()
    assert len(prices) >= 1
    names = [p["product_name"] for p in prices]
    assert "Arroz 5kg" in names


@pytest.mark.asyncio
async def test_get_prices_by_barcode(client: AsyncClient):
    """Busca por barcode deve retornar só preços daquele produto."""
    tokens = await _register_user(client, "prices3@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    barcode = "7890000099999"
    await client.post("/api/v1/prices/", json={
        "product_name": "Produto X",
        "barcode": barcode,
        "price": 5.00,
        "supermarket": "Pão de Açúcar",
    }, headers=headers)

    response = await client.get(f"/api/v1/prices/barcode/{barcode}")
    assert response.status_code == 200
    prices = response.json()
    assert len(prices) == 1
    assert prices[0]["barcode"] == barcode


@pytest.mark.asyncio
async def test_get_prices_by_barcode_not_found(client: AsyncClient):
    """Barcode inexistente deve retornar lista vazia."""
    response = await client.get("/api/v1/prices/barcode/0000000000000")
    assert response.status_code == 200
    assert response.json() == []



@pytest.mark.asyncio
async def test_register_price_rejects_invalid_submission_without_awarding_xp(client: AsyncClient):
    tokens = await _register_user(client, "invalid-prices@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    me_before = await client.get("/api/v1/users/me", headers=headers)
    xp_before = me_before.json()["xp"]
    contrib_before = me_before.json()["contributions"]

    valid_payload = {
        "product_name": "Produto válido",
        "barcode": "7890000000099",
        "price": 2.50,
        "supermarket": "Mercado Central",
    }
    invalid_payloads = [
        {**valid_payload, "price": 0},
        {**valid_payload, "price": -1},
        {**valid_payload, "barcode": "   "},
        {**valid_payload, "supermarket": "   "},
        {**valid_payload, "product_name": "   "},
    ]

    for payload in invalid_payloads:
        response = await client.post("/api/v1/prices/", json=payload, headers=headers)
        assert response.status_code == 422

    me_after = await client.get("/api/v1/users/me", headers=headers)
    assert me_after.json()["xp"] == xp_before
    assert me_after.json()["contributions"] == contrib_before

@pytest.mark.asyncio
async def test_register_price_increments_user_xp(client: AsyncClient):
    """
    Gamificação: registrar preço deve incrementar contributions e XP do usuário.
    """
    tokens = await _register_user(client, "xp@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    # Verifica XP inicial
    me_before = await client.get("/api/v1/users/me", headers=headers)
    xp_before = me_before.json()["xp"]
    contrib_before = me_before.json()["contributions"]

    # Registra preço
    await client.post("/api/v1/prices/", json={
        "product_name": "Teste XP",
        "barcode": "7891111111111",
        "price": 1.00,
        "supermarket": "Qualquer",
    }, headers=headers)

    # Verifica XP após
    me_after = await client.get("/api/v1/users/me", headers=headers)
    assert me_after.json()["xp"] == xp_before + 25
    assert me_after.json()["contributions"] == contrib_before + 1


@pytest.mark.asyncio
async def test_profile_rewards_and_duplicate_reports(client: AsyncClient):
    a = await _register_user(client, "profile-reward-a@example.com")
    b = await _register_user(client, "profile-reward-b@example.com")
    ha = {"Authorization": f"Bearer {a['access_token']}"}
    hb = {"Authorization": f"Bearer {b['access_token']}"}
    payload = {"product_name": "Produto perfil", "barcode": "7895551112233", "price": 8.0, "supermarket": "Mercado A"}
    first = await client.post("/api/v1/prices/", json=payload, headers=ha)
    assert first.status_code == 201
    duplicate = await client.post("/api/v1/prices/", json={**payload, "supermarket": " mercado a "}, headers=ha)
    assert duplicate.json()["id"] == first.json()["id"]
    assert duplicate.json()["created_at"] == first.json()["created_at"]
    changed = await client.post("/api/v1/prices/", json={**payload, "price": 9.0}, headers=ha)
    assert changed.json()["id"] == first.json()["id"]
    me = (await client.get("/api/v1/users/me", headers=ha)).json()
    assert me["xp"] == 25
    assert me["contributions"] == 1
    assert me["products_contributed"] == 1
    assert me["supermarkets_contributed"] == 1
    assert me["streak_days"] == 1
    assert me["recent_contributions"][0]["price"] == 9.0

    for payload_b in [{**payload, "price": 9.0}, {**payload, "supermarket": "Mercado B"}, {**payload, "price": 10.0, "supermarket": "Mercado C"}]:
        assert (await client.post("/api/v1/prices/", json=payload_b, headers=hb)).status_code == 201
    summary = (await client.get("/api/v1/users/me", headers=hb)).json()
    assert summary["xp"] == 25
    assert summary["contributions"] == 3
    assert summary["products_contributed"] == 1
    assert summary["supermarkets_contributed"] == 3
    assert "explorer" in summary["badges"]
    assert (await client.post("/api/v1/prices/", json={**payload, "owner_user_id": me["id"]}, headers=hb)).status_code == 409

    # A third account changing an existing price gets 10 XP.
    c = await _register_user(client, "profile-reward-c@example.com")
    hc = {"Authorization": f"Bearer {c['access_token']}"}
    assert (await client.post("/api/v1/prices/", json={**payload, "price": 11.0}, headers=hc)).status_code == 201
    assert (await client.get("/api/v1/users/me", headers=hc)).json()["xp"] == 10


@pytest.mark.asyncio
async def test_confirmation_resets_at_brasilia_midnight(client, monkeypatch):
    from datetime import datetime
    from app.core.presentation.routers import prices

    class Clock(datetime):
        @classmethod
        def utcnow(cls):
            return cls.now_utc

    tokens = await _register_user(client, "midnight@example.com")
    headers = {"Authorization": "Bearer " + tokens["access_token"]}
    payload = {"product_name": "Arroz", "barcode": "7895551112233", "price": 8, "supermarket": "Loja"}
    monkeypatch.setattr(prices, "datetime", Clock)
    ids = []
    for hour, minute in [(0, 30), (2, 59), (3, 0)]:
        Clock.now_utc = datetime(2026, 12, 18, hour, minute)
        response = await client.post("/api/v1/prices/", json=payload, headers=headers)
        ids.append(response.json()["id"])
    assert ids[0] == ids[1] != ids[2]



@pytest.mark.asyncio
async def test_stats_use_latest_price_per_store_and_count_every_database_row(client, engine):
    from datetime import datetime, timedelta
    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.core.infrastructure.database.models import PriceModel, ProductModel
    from app.core.presentation.routers.prices import _invalidate_stats

    _invalidate_stats()
    baseline = (await client.get("/api/v1/prices/stats")).json()

    now = datetime.utcnow()
    # A cotação antiga extrema não pode influenciar a economia.
    # Várias confirmações do mesmo mercado também não são novas lojas.
    rows = [
        PriceModel(product_name="Arroz estatísticas", barcode="7890000012391", supermarket="Mercado A", price=100, created_at=now - timedelta(days=1)),
        PriceModel(product_name="Arroz estatísticas", barcode="7890000012391", supermarket=" mercado a ", price=12, created_at=now),
        PriceModel(product_name="Arroz estatísticas", barcode="7890000012391", supermarket="Mercado B", price=8, created_at=now),
        PriceModel(product_name="Feijão estatísticas", barcode="7890000012392", supermarket="Mercado C", price=99, created_at=now - timedelta(days=1)),
        PriceModel(product_name="Feijão estatísticas", barcode="7890000012392", supermarket="Mercado C", price=7, created_at=now),
    ]
    # Mais de 200 registros: o contador não depende da paginação de GET /prices.
    rows += [
        PriceModel(product_name="Café estatísticas", barcode="7890000012393", supermarket="Mercado A", price=20 + n, created_at=now - timedelta(days=2, seconds=n))
        for n in range(210)
    ]
    async with async_sessionmaker(engine)() as db:
        db.add_all(rows)
        await db.commit()
    _invalidate_stats()
    try:
        response = await client.get("/api/v1/prices/stats")
        assert response.status_code == 200
        result = response.json()
        assert result["prices_count"] == baseline["prices_count"] + len(rows)
        assert result["potential_savings"] == pytest.approx(baseline["potential_savings"] + 4.00)
    
        # Alterar o preço atual pelo endpoint deve invalidar o cache imediatamente.
        tokens = await _register_user(client, "price-stats@example.com")
        headers = {"Authorization": "Bearer " + tokens["access_token"]}
        report = await client.post("/api/v1/prices/", json={
            "product_name": "Arroz estatísticas", "barcode": "7890000012391",
            "supermarket": "Mercado B", "price": 10,
        }, headers=headers)
        assert report.status_code == 201
        refreshed = (await client.get("/api/v1/prices/stats")).json()
        assert refreshed["prices_count"] == result["prices_count"] + 1
        assert refreshed["potential_savings"] == pytest.approx(baseline["potential_savings"] + 2.00)
    finally:
        async with async_sessionmaker(engine)() as db:
            barcodes = ["7890000012391", "7890000012392", "7890000012393"]
            await db.execute(delete(PriceModel).where(PriceModel.barcode.in_(barcodes)))
            await db.execute(delete(ProductModel).where(ProductModel.barcode.in_(barcodes)))
            await db.commit()
        _invalidate_stats()


@pytest.mark.asyncio
async def test_current_product_price_ignores_historical_low(client, engine):
    from datetime import datetime, timedelta
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.core.infrastructure.database.models import PriceModel

    now = datetime.utcnow()
    barcode = "7890000012348"
    async with async_sessionmaker(engine)() as db:
        db.add_all([
            PriceModel(product_name="Produto piloto exclusivo", barcode=barcode, supermarket="Loja A", price=1, created_at=now - timedelta(days=1)),
            PriceModel(product_name="Produto piloto exclusivo", barcode=barcode, supermarket=" loja a ", price=9, created_at=now),
            PriceModel(product_name="Produto piloto exclusivo", barcode=barcode, supermarket="Loja B", price=7, created_at=now),
        ])
        await db.commit()
    result = await client.get("/api/v1/prices/current-products", params={"q": barcode})
    assert result.status_code == 200
    assert len(result.json()) == 1
    assert result.json()[0]["price"] == 7
    recent = await client.get("/api/v1/prices/recent-products")
    assert recent.status_code == 200
    quotes = [(item["barcode"], item["supermarket"].strip().lower()) for item in recent.json()]
    assert len(quotes) == len(set(quotes))
    assert len(quotes) <= 5


@pytest.mark.asyncio
async def test_recent_prices_are_five_latest_city_quotes_from_all_users(client, engine, monkeypatch):
    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.config import settings
    from app.core.infrastructure.database.models import (
        PriceModel, ProductModel, SupermarketModel, PriceContributionModel,
    )
    from app.core.presentation.routers import prices as router

    monkeypatch.setattr(settings, "product_image_allowed_hosts", "example.com")
    async def upload(_):
        return "https://example.com/recent-price.jpg"
    monkeypatch.setattr(router, "store_product_photo", upload)
    city, other_city = "recent-feed:AC", "recent-feed:MA"
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        stores = [SupermarketModel(name=name, city_key=region) for name, region in
                  [("Mercado A", city), ("Mercado B", city), ("Mercado A", other_city)]]
        db.add_all(stores)
        await db.commit()
        store_ids = [store.id for store in stores]
    a = await _register_user(client, "recent-feed-a@example.com")
    b = await _register_user(client, "recent-feed-b@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    hb = {"Authorization": "Bearer " + b["access_token"]}
    barcodes = [f"78999991230{n:02d}" for n in range(7)]

    async def report(n, store_index, owner, amount, key, region=city):
        result = await client.post("/api/v1/prices/", headers=owner, json={
            "product_name": f"Produto recente {n}", "barcode": barcodes[n], "price": amount,
            "supermarket": stores[store_index].name, "supermarket_id": store_ids[store_index],
            "city_key": region, "client_key": key,
        })
        assert result.status_code == 201, result.text
        return result.json()

    try:
        await report(0, 0, ha, 2, "feed-0")
        await report(1, 0, ha, 3, "feed-1-old")
        expected = [
            await report(2, 0, hb, 4, "feed-2"),
            await report(3, 1, ha, 5, "feed-3"),
            await report(1, 0, hb, 6, "feed-1-new"),
            await report(4, 0, ha, 7, "feed-4a"),
            await report(4, 1, hb, 8, "feed-4b"),
        ]
        await report(5, 2, ha, 99, "feed-other", other_city)
        replay = await report(4, 1, hb, 8, "feed-4b")
        assert replay["id"] == expected[-1]["id"]
        photo = await client.post("/api/v1/prices/" + expected[-2]["id"] + "/photo",
                                  json={"image": "abcd"}, headers=ha)
        assert photo.status_code == 200, photo.text

        path = "/api/v1/prices/recent-products"
        response = await client.get(path, params={"city": city}, headers=ha)
        assert response.status_code == 200, response.text
        rows = response.json()
        assert [row["id"] for row in rows] == [row["id"] for row in reversed(expected)]
        assert {row["supermarket_id"] for row in rows} == set(store_ids[:2])
        assert all(row["city_key"] == city for row in rows)
        # Shared catalogue photo and private contributor IDs.
        assert rows[0]["image_url"] == rows[1]["image_url"] == "https://example.com/recent-price.jpg"
        assert rows[0]["user_id"] is None
        assert rows[1]["user_id"] == expected[-2]["user_id"]
        guest = (await client.get(path, params={"city": city})).json()
        assert [row["id"] for row in guest] == [row["id"] for row in rows]
        assert all(row["user_id"] is None for row in guest)
        other = (await client.get(path, params={"city": other_city})).json()
        assert len(other) == 1 and other[0]["price"] == 99
    finally:
        async with async_sessionmaker(engine)() as db:
            await db.execute(delete(PriceContributionModel).where(PriceContributionModel.barcode.in_(barcodes)))
            await db.execute(delete(PriceModel).where(PriceModel.barcode.in_(barcodes)))
            await db.execute(delete(ProductModel).where(ProductModel.barcode.in_(barcodes)))
            await db.execute(delete(SupermarketModel).where(SupermarketModel.id.in_(store_ids)))
            await db.commit()
        router._invalidate_stats()


@pytest.mark.asyncio
async def test_contribution_history_is_private_but_price_comparison_remains_public(client):
    from tests.conftest import _register_user
    owner = await _register_user(client, "private-price-owner@example.com")
    other = await _register_user(client, "private-price-other@example.com")
    headers = {"Authorization": f"Bearer {owner['access_token']}"}
    other_headers = {"Authorization": f"Bearer {other['access_token']}"}
    report = await client.post("/api/v1/prices/", headers=headers, json={
        "product_name": "Privacy test rice", "barcode": "7899999111222",
        "price": 12.50, "supermarket": "Mercado Piloto",
    })
    assert report.status_code == 201
    owner_id = report.json()["user_id"]
    assert owner_id
    path = "/api/v1/prices/barcode/7899999111222"
    assert (await client.get(path)).json()[0]["user_id"] is None
    assert (await client.get(path, headers=other_headers)).json()[0]["user_id"] is None
    assert (await client.get(path, headers=headers)).json()[0]["user_id"] == owner_id
    history = f"/api/v1/prices/user/{owner_id}"
    assert (await client.get(history)).status_code in (401, 403)
    assert (await client.get(history, headers=other_headers)).status_code == 404
    assert (await client.get(history, headers=headers)).status_code == 200


@pytest.mark.asyncio
async def test_shared_accent_search_store_and_private_contribution_audit(client, engine, monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.core.infrastructure.database.models import SupermarketModel, PriceContributionModel
    from app.core.presentation.routers import prices as router
    from app.config import settings
    from tests.conftest import _register_user

    monkeypatch.setattr(settings, "product_image_allowed_hosts", "example.com")
    async def upload(_):
        return "https://example.com/shared-audit.jpg"
    monkeypatch.setattr(router, "store_product_photo", upload)
    city = "teste-sync:MA"
    async with async_sessionmaker(engine)() as db:
        market = SupermarketModel(name="Mercado São João", city_key=city, city_name="Teste Sync", state_code="MA")
        db.add(market)
        await db.commit()
        await db.refresh(market)
        market_id = market.id
    a = await _register_user(client, "audit-shared-a@example.com")
    b = await _register_user(client, "audit-shared-b@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    hb = {"Authorization": "Bearer " + b["access_token"]}
    rows = []
    for barcode, name in [("7898888000001", "Zebra Audit"), ("7898888000002", "ÁGUÁ Audit"), ("7898888000003", "Açúcar Audit")]:
        data = {"barcode": barcode, "product_name": name, "brand": "São Audit", "price": 11.25,
                "supermarket": "mercado sao joao", "city_key": city, "client_key": "client-" + barcode}
        response = await client.post("/api/v1/prices/", json=data, headers=ha)
        assert response.status_code == 201, response.text
        assert response.json()["supermarket_id"] == market_id
        rows.append((data, response.json()))
    data, first = rows[2]
    photo = await client.post("/api/v1/prices/" + first["id"] + "/photo", json={"image": "abcd"}, headers=ha)
    assert photo.status_code == 200, photo.text
    correction = await client.post("/api/v1/prices/", json={**data, "price": 12.5, "client_key": "correction-audit"}, headers=ha)
    assert correction.status_code == 201
    replay = await client.post("/api/v1/prices/", json=data, headers=ha)
    assert replay.status_code == 201
    assert replay.json()["price"] == 12.5
    path = "/api/v1/prices/current-products"
    query = await client.get(path, params={"q": "ACUCAR", "city": city}, headers=hb)
    assert query.status_code == 200, query.text
    assert len(query.json()) == 1
    assert query.json()[0]["image_url"] == "https://example.com/shared-audit.jpg"
    assert query.json()[0]["user_id"] is None
    assert query.json()[0]["price"] == 12.5
    ordered = await client.get(path, params={"q": "audit", "city": city, "supermarket": "Mercado Sao Joao"}, headers=hb)
    assert ordered.status_code == 200
    assert [p["barcode"] for p in ordered.json()] == ["7898888000003", "7898888000002", "7898888000001"]
    catalog = await client.get("/api/v1/products/catalog", params={"q": "ACUCAR AUDIT"})
    assert catalog.status_code == 200
    assert catalog.json()[0]["image_url"] == "https://example.com/shared-audit.jpg"
    async with async_sessionmaker(engine)() as db:
        events = (await db.execute(select(PriceContributionModel).where(PriceContributionModel.barcode == data["barcode"]))).scalars().all()
        assert {entry.kind for entry in events} == {"product", "correction", "photo"}
        assert len(events) == 3
        assert all(entry.user_id == first["user_id"] for entry in events)
        # The suite's test database is shared; don't leave a synthetic market/quotes behind.
        from sqlalchemy import delete
        from app.core.infrastructure.database.models import PriceModel, ProductModel
        barcodes = [row[0]["barcode"] for row in rows]
        await db.execute(delete(PriceContributionModel).where(PriceContributionModel.barcode.in_(barcodes)))
        await db.execute(delete(PriceModel).where(PriceModel.barcode.in_(barcodes)))
        await db.execute(delete(ProductModel).where(ProductModel.barcode.in_(barcodes)))
        await db.execute(delete(SupermarketModel).where(SupermarketModel.id == market_id))
        await db.commit()


@pytest.mark.asyncio
async def test_public_price_activity_actual_actor_and_action(client):
    actors = []
    for i, name in enumerate(("Cleilton Sobrenome", "Damires Sobrenome", "Ana Sobrenome")):
        token = await _register_user(client, f"activity-actor-{i}@example.com")
        headers = {"Authorization": "Bearer " + token["access_token"]}
        assert (await client.put("/api/v1/users/me", json={"name": name}, headers=headers)).status_code == 200
        actors.append(headers)
    payload = {"product_name": "Produto atividade", "barcode": "7898881234561",
               "price": 12, "supermarket": "Loja atividade"}
    first = (await client.post("/api/v1/prices/", json=payload, headers=actors[0])).json()
    assert first["actor_first_name"] == "Cleilton"
    assert first["action"] == "registered"
    confirmed = (await client.post("/api/v1/prices/", json=payload, headers=actors[1])).json()
    assert confirmed["actor_first_name"] == "Damires"
    assert confirmed["action"] == "confirmed"
    retry = (await client.post("/api/v1/prices/", json={**payload, "client_key": "new-retry-key"}, headers=actors[0])).json()
    assert retry["action"] == "registered"
    updated = (await client.post("/api/v1/prices/", json={**payload, "price": 13}, headers=actors[2])).json()
    assert updated["action"] == "updated"
    rows = (await client.get("/api/v1/prices/barcode/" + payload["barcode"], headers=actors[0])).json()
    by_id = {r["id"]: r for r in rows}
    assert by_id[confirmed["id"]]["actor_first_name"] == "Damires"
    assert by_id[confirmed["id"]]["user_id"] is None
    assert by_id[confirmed["id"]]["action"] == "confirmed"
    correction = (await client.post("/api/v1/prices/", json={**payload, "price": 14}, headers=actors[1])).json()
    assert correction["id"] == confirmed["id"]
    assert correction["action"] == "updated"
