"""
Testes de integração — Users Router
Cobre: GET /users/me, PUT /users/me (atualização de perfil).
"""
import pytest
from httpx import AsyncClient
from tests.conftest import _register_user


@pytest.mark.asyncio
async def test_get_me_unauthenticated(client: AsyncClient):
    """GET /me sem token deve retornar 401 ou 403 (HTTPBearer)."""
    response = await client.get("/api/v1/users/me")
    assert response.status_code in (401, 403)


@pytest.mark.asyncio
async def test_get_me_authenticated(client: AsyncClient):
    """GET /me com token válido retorna perfil do usuário."""
    tokens = await _register_user(client, "me@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    response = await client.get("/api/v1/users/me", headers=headers)
    assert response.status_code == 200
    data = response.json()
    assert data["email"] == "me@example.com"
    assert data["name"] == "Usuário Teste"
    assert data["level"] == 1
    assert data["xp"] == 0
    assert data["contributions"] == 0
    assert "id" in data


@pytest.mark.asyncio
async def test_update_profile_name(client: AsyncClient):
    """PUT /me deve atualizar o nome do usuário."""
    tokens = await _register_user(client, "update@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    response = await client.put("/api/v1/users/me", json={"name": "Novo Nome"}, headers=headers)
    assert response.status_code == 200
    assert response.json()["name"] == "Novo Nome"


@pytest.mark.asyncio
async def test_update_profile_avatar(client: AsyncClient):
    """PUT /me deve atualizar o avatar_url do usuário."""
    tokens = await _register_user(client, "avatar@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    avatar_url = "https://example.com/avatar.png"
    response = await client.put("/api/v1/users/me", json={"avatar_url": avatar_url}, headers=headers)
    assert response.status_code == 200
    assert response.json()["avatar_url"] == avatar_url


@pytest.mark.asyncio
async def test_update_profile_partial(client: AsyncClient):
    """PUT /me com apenas um campo não deve zerar os outros."""
    tokens = await _register_user(client, "partial@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    # Primeiro seta o avatar
    await client.put("/api/v1/users/me", json={"avatar_url": "https://example.com/a.png"}, headers=headers)

    # Depois atualiza só o nome
    response = await client.put("/api/v1/users/me", json={"name": "Só Nome"}, headers=headers)
    assert response.status_code == 200
    data = response.json()
    assert data["name"] == "Só Nome"
    assert data["avatar_url"] == "https://example.com/a.png"  # deve permanecer


@pytest.mark.asyncio
async def test_me_invalid_token(client: AsyncClient):
    """Token inválido deve retornar 401 ou 403."""
    response = await client.get("/api/v1/users/me", headers={"Authorization": "Bearer token.invalido"})
    assert response.status_code in (401, 403)


@pytest.mark.asyncio
async def test_profile_validation_and_account_guard(client: AsyncClient):
    tokens = await _register_user(client, "profile-validation@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    assert (await client.put("/api/v1/users/me", json={"name": "  "}, headers=headers)).status_code == 422
    assert (await client.put("/api/v1/users/me", json={"avatar_url": "file:///local/photo.jpg"}, headers=headers)).status_code == 422
    assert (await client.put("/api/v1/users/me", json={"name": "Wrong", "expected_user_id": "other"}, headers=headers)).status_code == 409
    res = await client.put("/api/v1/users/me", json={"name": "  Novo nome  ", "avatar_url": "avatar3"}, headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["name"] == "Novo nome"
    assert data["avatar_url"] == "avatar3"
    assert data["joined_date"]
    assert data["recent_contributions"] == []
    assert data["badges"] == []


@pytest.mark.asyncio
async def test_delete_account_removes_user_data_and_revokes_all_sessions(client, engine):
    from sqlalchemy import select, func
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.core.infrastructure.database import models as m
    tokens = await _register_user(client, "delete-account@example.com")
    other = await _register_user(client, "delete-account-other@example.com")
    headers = {"Authorization": f"Bearer {tokens['access_token']}"}
    other_headers = {"Authorization": f"Bearer {other['access_token']}"}
    uid = (await client.get("/api/v1/users/me", headers=headers)).json()["id"]
    other_id = (await client.get("/api/v1/users/me", headers=other_headers)).json()["id"]
    second = (await client.post("/api/v1/auth/login", json={"email":"delete-account@example.com","password":"Senha@123"})).json()
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as db:
        db.add(m.PriceModel(product_name="Teste", barcode="account-delete-one", price=5, supermarket="Mercado", user_id=uid))
        db.add(m.PriceModel(product_name="Teste", barcode="account-delete-one", price=6, supermarket="Mercado", user_id=other_id))
        basket = m.SavedBasketModel(user_id=uid, name="Privada", supermarket="Mercado")
        db.add(basket)
        await db.flush()
        basket_id = basket.id
        db.add(m.SavedBasketItemModel(basket_id=basket_id, barcode="account-delete-one", product_name="Teste", price=5, quantity=1))
        await db.commit()
    body = {"expected_user_id": uid, "confirmation": "EXCLUIR"}
    assert (await client.post("/api/v1/users/me/delete", json=body)).status_code in (401, 403)
    assert (await client.post("/api/v1/users/me/delete", json=body, headers=other_headers)).status_code == 409
    assert (await client.post("/api/v1/users/me/delete", json={**body,"confirmation":"cancel"}, headers=headers)).status_code == 422
    assert (await client.post("/api/v1/users/me/delete", json=body, headers=headers)).status_code == 204
    for access in (tokens["access_token"], second["access_token"]):
        assert (await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {access}"})).status_code == 401
    assert (await client.post("/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]})).status_code == 401
    assert (await client.get("/api/v1/users/me", headers=other_headers)).status_code == 200
    async with factory() as db:
        assert await db.get(m.UserModel, uid) is None
        assert await db.get(m.SavedBasketModel, basket_id) is None
        assert await db.scalar(select(func.count()).select_from(m.SavedBasketItemModel).where(m.SavedBasketItemModel.basket_id == basket_id)) == 0
        for model in (m.PriceModel, m.AuthSessionModel, m.RefreshTokenModel, m.AuthAccountState):
            assert await db.scalar(select(func.count()).select_from(model).where(model.user_id == uid)) == 0
        assert await db.scalar(select(func.count()).select_from(m.PriceModel).where(m.PriceModel.user_id == other_id)) == 1


@pytest.mark.asyncio
async def test_profile_history_deduplicates_before_limiting_and_keeps_store_identity(client, engine):
    from datetime import datetime, timedelta
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.core.infrastructure.database.models import PriceModel, SupermarketModel
    token = await _register_user(client, "activity-dedup-profile@example.com")
    headers = {"Authorization": "Bearer " + token["access_token"]}
    owner = (await client.get("/api/v1/users/me", headers=headers)).json()["id"]
    now = datetime(2026, 12, 30, 15)
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        stores = [SupermarketModel(name="Mercado Perfil", city_key=city)
                  for city in ("xapuri:AC", "buriticupu:MA")]
        db.add_all(stores)
        await db.flush()
        for i in range(12):
            db.add(PriceModel(user_id=owner, product_name="Água", barcode="7891234567800",
                price=12+i, supermarket=stores[0].name, supermarket_id=stores[0].id,
                created_at=now-timedelta(days=i)))
        db.add(PriceModel(user_id=owner, product_name="Água", barcode="7891234567800",
            price=10, supermarket=stores[1].name, supermarket_id=stores[1].id,
            created_at=now-timedelta(hours=1)))
        for i in range(10):
            db.add(PriceModel(user_id=owner, product_name=f"Produto {i}", barcode=f"78912345678{i+10}",
                price=5, supermarket=stores[0].name, supermarket_id=stores[0].id,
                created_at=now-timedelta(days=20+i)))
        await db.commit()
    response = await client.get("/api/v1/users/me", headers=headers)
    assert response.status_code == 200
    data = response.json()
    assert data["contributions"] == 23
    assert data["products_contributed"] == 11
    assert data["supermarkets_contributed"] == 2
    recent = data["recent_contributions"]
    assert len(recent) == 10
    assert len({(row["barcode"], row["supermarket_id"]) for row in recent}) == 10
    assert recent[0]["price"] == 12
    assert recent[1]["price"] == 10
