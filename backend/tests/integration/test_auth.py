"""
Testes de integração — Auth Router
Cobre: register, login, refresh token, logout.
"""
import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_health_check(client: AsyncClient):
    response = await client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["service"] == "taquanto-api"


@pytest.mark.asyncio
async def test_register_success(client: AsyncClient):
    response = await client.post("/api/v1/auth/register", json={
        "name": "João Silva",
        "email": "joao@example.com",
        "password": "Senha@123",
    })
    assert response.status_code == 201
    data = response.json()
    assert "access_token" in data
    assert "refresh_token" in data
    assert data["token_type"] == "bearer"


@pytest.mark.asyncio
async def test_register_duplicate_email(client: AsyncClient):
    payload = {"name": "A", "email": "dup@example.com", "password": "Senha@123"}
    await client.post("/api/v1/auth/register", json=payload)
    response = await client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == 409
    assert "E-mail já cadastrado" in response.json()["detail"]


@pytest.mark.asyncio
async def test_login_success(client: AsyncClient):
    email = "login@example.com"
    password = "Senha@123"
    await client.post("/api/v1/auth/register", json={"name": "Login", "email": email, "password": password})

    response = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert "refresh_token" in data


@pytest.mark.asyncio
async def test_login_wrong_password(client: AsyncClient):
    email = "wrong@example.com"
    await client.post("/api/v1/auth/register", json={"name": "W", "email": email, "password": "Certa@123"})

    response = await client.post("/api/v1/auth/login", json={"email": email, "password": "Errada@123"})
    assert response.status_code == 401
    assert "Credenciais inválidas" in response.json()["detail"]


@pytest.mark.asyncio
async def test_login_nonexistent_user(client: AsyncClient):
    response = await client.post("/api/v1/auth/login", json={"email": "naoexiste@example.com", "password": "x"})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_refresh_token_rotation(client: AsyncClient):
    reg = await client.post("/api/v1/auth/register", json={
        "name": "Refresh", "email": "refresh@example.com", "password": "Senha@123"
    })
    old_refresh = reg.json()["refresh_token"]

    response = await client.post("/api/v1/auth/refresh", json={"refresh_token": old_refresh})
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert "refresh_token" in data
    # Token rotacionado — novo refresh deve ser diferente
    assert data["refresh_token"] != old_refresh


@pytest.mark.asyncio
async def test_refresh_invalid_token(client: AsyncClient):
    response = await client.post("/api/v1/auth/refresh", json={"refresh_token": "token.invalido.aqui"})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_logout_revokes_token(client: AsyncClient):
    reg = await client.post("/api/v1/auth/register", json={
        "name": "Logout", "email": "logout@example.com", "password": "Senha@123"
    })
    refresh_token = reg.json()["refresh_token"]

    # Logout
    resp = await client.post("/api/v1/auth/logout", json={"refresh_token": refresh_token})
    assert resp.status_code == 204

    # Tentar usar o refresh após logout → deve falhar
    resp2 = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert resp2.status_code == 401


@pytest.mark.asyncio
async def test_register_validates_password_and_normalizes_email(client):
    invalid = await client.post("/api/v1/auth/register", json={
        "name": "Teste", "email": "new-invalid@example.com", "password": "abc",
    })
    assert invalid.status_code == 422
    too_long = await client.post("/api/v1/auth/register", json={
        "name": "Teste", "email": "new-invalid@example.com", "password": "é" * 37,
    })
    assert too_long.status_code == 422
    payload = {"name": " Teste ", "email": "MixedCase@example.com", "password": "Senha@123"}
    assert (await client.post("/api/v1/auth/register", json=payload)).status_code == 201
    payload["email"] = "mixedcase@example.com"
    assert (await client.post("/api/v1/auth/register", json=payload)).status_code == 409


@pytest.mark.asyncio
async def test_verification_and_password_recovery(client, monkeypatch):
    from app.core.presentation.routers import auth

    sent = []
    async def capture(email, purpose, code):
        sent.append((email, purpose, code))

    monkeypatch.setattr(auth, "email_configured", lambda: True)
    monkeypatch.setattr(auth, "send_account_code", capture)
    monkeypatch.setattr(auth.settings, "auth_require_email_verification", True)
    monkeypatch.setattr(auth.settings, "auth_require_policy_acceptance", True)
    email = "verify-pilot@example.com"
    password = "SenhaAntiga123"
    payload = {"name": "Teste", "email": email, "password": password}
    assert (await client.post("/api/v1/auth/register", json=payload)).status_code == 400
    payload["accepted_policy"] = True
    reg = await client.post("/api/v1/auth/register", json=payload)
    assert reg.status_code == 201
    assert reg.json()["verification_required"] is True
    assert reg.json()["access_token"] is None
    assert sent[0][:2] == (email, "verify")
    login = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.json()["verification_required"] is True
    code = sent[0][2]
    wrong_code = "00000000" if code != "00000000" else "11111111"
    assert (await client.post("/api/v1/auth/verify-email", json={
        "email": email, "password": password, "code": wrong_code,
    })).status_code == 400
    verified = await client.post("/api/v1/auth/verify-email", json={
        "email": email, "password": password, "code": code,
    })
    assert verified.status_code == 200
    old = verified.json()
    assert old["access_token"] and old["refresh_token"]
    assert (await client.post("/api/v1/auth/verify-email", json={
        "email": email, "password": password, "code": code,
    })).status_code == 400

    unknown = await client.post("/api/v1/auth/forgot-password", json={"email": "not-here@example.com"})
    known = await client.post("/api/v1/auth/forgot-password", json={"email": email})
    assert unknown.status_code == known.status_code == 202
    assert unknown.json() == known.json()
    assert sent[-1][:2] == (email, "reset")
    reset_code = sent[-1][2]
    new_password = "NovaSenha123!"
    reset_payload = {"email": email, "code": reset_code, "password": new_password}
    assert (await client.post("/api/v1/auth/reset-password", json=reset_payload)).status_code == 204
    assert (await client.post("/api/v1/auth/reset-password", json=reset_payload)).status_code == 400
    assert (await client.post("/api/v1/auth/refresh", json={"refresh_token": old["refresh_token"]})).status_code == 401
    assert (await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {old['access_token']}"})).status_code == 401
    assert (await client.post("/api/v1/auth/login", json={"email": email, "password": password})).status_code == 401
    assert (await client.post("/api/v1/auth/login", json={"email": email, "password": new_password})).status_code == 200


@pytest.mark.asyncio
async def test_email_verification_required_fails_closed_without_provider(client, monkeypatch):
    from app.core.presentation.routers import auth
    monkeypatch.setattr(auth, "email_configured", lambda: False)
    monkeypatch.setattr(auth.settings, "auth_require_email_verification", True)
    response = await client.post("/api/v1/auth/register", json={
        "email": "mail-disabled@example.com", "name": "Teste", "password": "Senha@123",
    })
    assert response.status_code == 503


@pytest.mark.asyncio
async def test_login_rate_limit(client):
    for _ in range(10):
        response = await client.post("/api/v1/auth/login", json={"email": "limit-pilot@example.com", "password": "wrong"})
        assert response.status_code == 401
    response = await client.post("/api/v1/auth/login", json={"email": "limit-pilot@example.com", "password": "wrong"})
    assert response.status_code == 429
    assert response.headers["Retry-After"]


@pytest.mark.asyncio
async def test_google_flow_requires_app_proof_and_single_use_code(client, monkeypatch):
    import hashlib
    from urllib.parse import urlparse, parse_qs
    from app.core.presentation.routers import google_auth

    monkeypatch.setattr(google_auth.settings, "google_sign_in_enabled", True)
    monkeypatch.setattr(google_auth.settings, "google_oauth_client_id", "test-client")
    monkeypatch.setattr(google_auth.settings, "google_oauth_client_secret", "test-secret")
    monkeypatch.setattr(google_auth.settings, "google_oauth_redirect_uri", "https://example.com/callback")

    async def claims(code, flow):
        assert code == "mock-google-code"
        return google_auth.GoogleClaims(sub="google-test-subject", email="google-new@example.com",
                                       email_verified=True, name="Google Test", nonce=flow.nonce)

    monkeypatch.setattr(google_auth, "fetch_google_claims", claims)
    proof = "a" * 64
    challenge = hashlib.sha256(proof.encode()).hexdigest()
    start = await client.post("/api/v1/auth/google/start", json={
        "challenge": challenge, "accepted_policy": True,
    })
    assert start.status_code == 200
    assert start.json()["url"].startswith("https://accounts.google.com/")
    state = start.json()["state"]
    callback = await client.get("/api/v1/auth/google/callback", params={"state": state, "code": "mock-google-code"})
    assert callback.status_code == 303
    query = parse_qs(urlparse(callback.headers["location"]).query)
    assert query["result"] == ["ok"]
    exchange = {"state": state, "proof": proof, "exchange_code": query["code"][0]}
    assert (await client.post("/api/v1/auth/google/exchange", json={**exchange, "proof": "b"*64})).status_code == 400
    assert (await client.post("/api/v1/auth/google/exchange", json={**exchange, "exchange_code": "z"*43})).status_code == 400
    response = await client.post("/api/v1/auth/google/exchange", json=exchange)
    assert response.status_code == 200
    assert response.json()["access_token"]
    assert (await client.post("/api/v1/auth/google/exchange", json=exchange)).status_code == 400


@pytest.mark.asyncio
async def test_pilot_register_does_not_send_email_even_with_provider(client, monkeypatch):
    from app.core.presentation.routers import auth

    sent = []

    async def capture(email, purpose, code):
        sent.append((email, purpose, code))

    monkeypatch.setattr(auth, "email_configured", lambda: True)
    monkeypatch.setattr(auth, "send_account_code", capture)
    monkeypatch.setattr(auth.settings, "auth_require_email_verification", False)
    email = "pilot-direct-signup@example.com"
    response = await client.post("/api/v1/auth/register", json={
        "name": "Pilot User", "email": email, "password": "Senha@123",
        "accepted_policy": True,
    })
    assert response.status_code == 201
    assert response.json()["verification_required"] is False
    assert response.json()["access_token"]
    assert not sent
    assert (await client.post("/api/v1/auth/forgot-password", json={"email": email})).status_code == 202
    assert sent[0][:2] == (email, "reset")


@pytest.mark.asyncio
async def test_new_refresh_token_is_stored_only_as_digest(client, engine):
    from sqlalchemy import select
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.core.infrastructure.database.models import RefreshTokenModel
    from app.core.presentation.routers.auth import refresh_digest

    registered = await client.post("/api/v1/auth/register", json={
        "name": "Digest Test", "email": "refresh-digest-pilot@example.com", "password": "Senha@123",
    })
    assert registered.status_code == 201
    token = registered.json()["refresh_token"]
    async with async_sessionmaker(engine)() as db:
        assert (await db.execute(select(RefreshTokenModel).where(RefreshTokenModel.token == token))).scalar_one_or_none() is None
        stored = (await db.execute(select(RefreshTokenModel).where(
            RefreshTokenModel.token == refresh_digest(token)
        ))).scalar_one()
        assert not stored.revoked
    assert (await client.post("/api/v1/auth/refresh", json={"refresh_token": token})).status_code == 200

@pytest.mark.asyncio
async def test_logout_revokes_access_and_rotated_refresh_but_not_other_device(client):
    payload = {"name": "Device", "email": "session-pilot@example.com", "password": "Senha@123"}
    first = (await client.post("/api/v1/auth/register", json=payload)).json()
    other = (await client.post("/api/v1/auth/login", json={"email": payload["email"], "password": payload["password"]})).json()
    rotated = (await client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})).json()
    async def me(tokens):
        return await client.get("/api/v1/users/me", headers={"Authorization": f"Bearer {tokens['access_token']}"})
    assert (await me(rotated)).status_code == 200
    assert (await client.post("/api/v1/auth/logout", json={"refresh_token": rotated["refresh_token"]})).status_code == 204
    assert (await me(first)).status_code == 401
    assert (await me(rotated)).status_code == 401
    assert (await me(other)).status_code == 200
    assert (await client.post("/api/v1/auth/refresh", json={"refresh_token": rotated["refresh_token"]})).status_code == 401


@pytest.mark.asyncio
async def test_default_api_docs_and_untrusted_cors_are_closed(client):
    for endpoint in ("/docs", "/redoc", "/openapi.json"):
        assert (await client.get(endpoint)).status_code == 404
    response = await client.options("/api/v1/auth/login", headers={
        "Origin": "https://untrusted.example", "Access-Control-Request-Method": "POST"
    })
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers
