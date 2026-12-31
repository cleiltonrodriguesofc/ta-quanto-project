import hashlib

import bcrypt
import pytest
from httpx import AsyncClient, ASGITransport
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from app.config import settings
from app.main import app
from app.core.infrastructure.database.models import AdminWebSession, UserPresenceModel, SupermarketModel, PriceModel
from app.core.presentation.routers.web_portal import CSRF, SESSION, digest
from tests.conftest import _register_user


@pytest.mark.asyncio
async def test_landing_is_public_and_admin_disabled(client, monkeypatch):
    monkeypatch.setattr(settings, "admin_web_username", "")
    monkeypatch.setattr(settings, "admin_web_password_hash", "")
    async def current_release():
        return {"version": "1.2.3", "url": "https://expo.dev/artifacts/eas/test-release.apk"}
    from app.core.infrastructure.android_release import android_release_feed
    monkeypatch.setattr(android_release_feed, "current", current_release)
    site = await client.get("/site")
    assert site.status_code == 200
    assert "Cleilton Rodrigues" in site.text
    assert "Cleilton Rodrigues dos Santos" not in site.text
    assert "antitranspirante" in site.text
    assert "R$ 18,00" in site.text and "R$ 16,00" in site.text
    assert "economizar tempo e dinheiro" in site.text
    assert "Compare preços" in site.text
    for detail in ("ProGrãos", "IPSEMB", "Comitê de Investimentos", "C PRO-I", "SigRU", "Mangá Digital"):
        assert detail in site.text
    assert "Banco da Amazônia" not in site.text
    assert "frame-ancestors 'none'" in site.headers["Content-Security-Policy"]
    assert site.headers["Referrer-Policy"] == "no-referrer"
    assert 'class="secondary-button guide-cta" href="/site/como-usar">Como usar o aplicativo' in site.text
    assert 'class="small-button guide-header-link" href="/site/como-usar"' in site.text
    guide = await client.get("/site/como-usar")
    assert guide.status_code == 200
    css_response = await client.get("/web-assets/portal.css")
    assert css_response.status_code == 200
    assert css_response.headers["content-type"].startswith("text/css")
    assert css_response.headers["cache-control"] == "no-cache"
    assert guide.headers["cache-control"] == "no-cache"
    css_version = hashlib.sha256(css_response.content).hexdigest()[:16]
    for page in (site, guide):
        assert f'href="/web-assets/portal.css?v={css_version}"' in page.text
    assert ".guide-hero" in css_response.text
    assert "prefers-reduced-motion" in css_response.text
    apk_url = "https://expo.dev/artifacts/eas/test-release.apk"
    assert site.text.count(f'href="{apk_url}"') == 2
    assert "Baixar para Android" in site.text
    assert "Versão 1.2.3 · APK Android · Em testes" in site.text
    assert f'href="{apk_url}"' in guide.text
    assert "Como usar o" in guide.text
    for anchor in ("conta", "consulta", "contribuir", "compras"):
        assert f'id="{anchor}"' in guide.text
    assert "Registrar preço" in guide.text
    assert "Vamos testar?" in guide.text
    assert "cinco produtos" in guide.text
    assert "Conheça as telas do app" in guide.text
    for name in ("inicio.webp", "produtos.webp", "supermercados.webp", "comparacao.webp"):
        image_path = f"/web-assets/guide/{name}"
        assert f'src="{image_path}"' in guide.text
        image = await client.get(image_path)
        assert image.status_code == 200
        assert image.headers["content-type"] == "image/webp"
        assert image.content[:4] == b"RIFF" and image.content[8:12] == b"WEBP"
    assert "ilustrações genéricas" in guide.text
    assert "/web-assets/guide/ilustracoes.webp" in css_response.text
    illustration = await client.get("/web-assets/guide/ilustracoes.webp")
    assert illustration.status_code == 200
    assert illustration.headers["content-type"] == "image/webp"
    assert illustration.content[:4] == b"RIFF" and illustration.content[8:12] == b"WEBP"
    assert "--blue:#1d4ed8" in css_response.text
    assert (await client.get("/web-assets/guide/other.webp")).status_code == 404
    assert guide.headers["Referrer-Policy"] == "no-referrer"
    assert "set-cookie" not in guide.headers
    assert 'href="/site"' in guide.text
    privacy = await client.get("/site/privacidade")
    assert privacy.status_code == 200
    assert "Cleilton Rodrigues" in privacy.text
    assert "Cleilton Rodrigues dos Santos" not in privacy.text
    for path in ("/web-assets/icon.png", "/web-assets/logo.png"):
        asset = await client.get(path)
        assert asset.status_code == 200
        assert asset.headers["content-type"] == "image/png"
        assert asset.content[:8] == bytes.fromhex("89504e470d0a1a0a")
    assert (await client.get("/admin")).status_code == 404


@pytest.mark.asyncio
async def test_presence_is_authenticated_and_one_record_per_user(client, engine):
    assert (await client.post("/api/v1/activity/heartbeat")).status_code == 401
    tokens = await _register_user(client, "presence-pilot@example.com")
    headers = {"Authorization": "Bearer " + tokens["access_token"]}
    assert (await client.post("/api/v1/activity/heartbeat", headers=headers)).status_code == 204
    assert (await client.post("/api/v1/activity/heartbeat", headers=headers)).status_code == 204
    async with async_sessionmaker(engine)() as db:
        assert await db.scalar(select(func.count()).select_from(UserPresenceModel)) == 1


@pytest.mark.asyncio
async def test_admin_session_privacy_csrf_and_logout(client, engine, monkeypatch):
    monkeypatch.setattr(settings, "admin_web_username", "test-operator")
    monkeypatch.setattr(settings, "admin_web_password_hash", bcrypt.hashpw(b"test-password-only", bcrypt.gensalt()).decode())
    monkeypatch.setattr(settings, "admin_web_origin", "https://test")
    await _register_user(client, "web-private@example.com", name="<script>alert(1)</script>")
    async with async_sessionmaker(engine)() as db:
        duplicate = SupermarketModel(name="4s")
        retained = SupermarketModel(name="Supermercado 4s")
        db.add_all([duplicate, retained])
        await db.flush()
        duplicate_id, retained_id = duplicate.id, retained.id
        db.add(PriceModel(product_name="Arroz", price=12, supermarket=retained.name, supermarket_id=retained.id))
        await db.commit()
    # A mobile JWT is never an administrator credential.
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as browser:
        denied = await browser.get("/admin")
        assert denied.status_code == 303
        assert denied.headers["location"] == "/admin/login"
        page = await browser.get("/admin/login")
        assert page.status_code == 200
        assert page.headers["cache-control"] == "no-store"
        # Browser form navigation must preserve the same-site Origin header.
        assert page.headers["Referrer-Policy"] == "same-origin"
        csrf = browser.cookies.get(CSRF)
        form = {"username": "test-operator", "password": "test-password-only", "csrf": csrf}
        assert (await browser.post("/admin/login", data={**form, "csrf": "invalid"})).status_code == 403
        assert (await browser.post("/admin/login", data=form, headers={"Origin": "https://other.test"})).status_code == 403
        assert (await browser.post("/admin/login", data=form, headers={"Origin": "null"})).status_code == 403
        signed = await browser.post("/admin/login", data=form, headers={"Origin": "https://test"})
        assert signed.status_code == 303
        assert any("HttpOnly" in cookie and "Secure" in cookie and "SameSite=strict" in cookie for cookie in signed.headers.get_list("set-cookie"))
        token = browser.cookies.get(SESSION)
        assert token
        async with async_sessionmaker(engine)() as db:
            assert await db.get(AdminWebSession, token) is None
            assert await db.get(AdminWebSession, digest(token)) is not None
        dashboard = await browser.get("/admin")
        assert dashboard.status_code == 200
        assert dashboard.headers["cache-control"] == "no-store"
        assert dashboard.headers["Referrer-Policy"] == "same-origin"
        assert "Usuários cadastrados" in dashboard.text
        assert "&lt;script&gt;alert(1)&lt;/script&gt;" in dashboard.text
        assert "web-private@example.com" not in dashboard.text
        assert "Supermercado 4s" in dashboard.text
        delete_page = await browser.get(f"/admin/supermarkets/{duplicate_id}/delete")
        assert delete_page.status_code == 200
        assert delete_page.headers["Referrer-Policy"] == "same-origin"
        assert (await browser.post(f"/admin/supermarkets/{duplicate_id}/delete", data={"confirm_name": "4s", "csrf": "invalid"})).status_code == 403
        delete_form = {"confirm_name": "Supermercado 4s", "csrf": browser.cookies.get(CSRF)}
        assert (await browser.post(f"/admin/supermarkets/{retained_id}/delete", data=delete_form)).status_code == 409
        assert (await browser.post(f"/admin/supermarkets/{duplicate_id}/delete", data=delete_form)).status_code == 409
        assert (await browser.post(f"/admin/supermarkets/{duplicate_id}/delete", data={**delete_form, "confirm_name": "4s"})).status_code == 303
        async with async_sessionmaker(engine)() as db:
            assert await db.get(SupermarketModel, duplicate_id) is None
            assert await db.get(SupermarketModel, retained_id) is not None
            assert await db.scalar(select(func.count()).select_from(PriceModel).where(PriceModel.supermarket_id == retained_id)) == 1
        assert (await browser.post("/admin/logout", data={"csrf": "wrong"})).status_code == 403
        assert (await browser.post("/admin/logout", data={"csrf": browser.cookies.get(CSRF)})).status_code == 303
        browser.cookies.set(SESSION, token, domain="test.local", path="/")
        assert (await browser.get("/admin", headers={"Cookie": f"{SESSION}={token}"})).status_code == 303


@pytest.mark.asyncio
async def test_web_delete_account_independent_of_admin(client, monkeypatch):
    from app.core.presentation.routers.web_portal import ACCOUNT_CSRF
    monkeypatch.setattr(settings, "admin_web_origin", "https://test")
    monkeypatch.setattr(settings, "admin_web_username", "")
    tokens = await _register_user(client, "web-delete@example.com")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as browser:
        page = await browser.get("/site/excluir-conta")
        assert page.status_code == 200
        assert "Excluir conta" in page.text
        assert page.headers["Cache-Control"] == "no-store"
        form = {"email":"web-delete@example.com", "password":"Senha@123", "confirmation":"EXCLUIR", "csrf":browser.cookies.get(ACCOUNT_CSRF)}
        assert (await browser.post("/site/excluir-conta", data={**form, "csrf":"wrong"})).status_code == 403
        assert (await browser.post("/site/excluir-conta", data=form, headers={"Origin":"https://other.test"})).status_code == 403
        assert (await browser.post("/site/excluir-conta", data={**form,"password":"wrong"})).status_code == 401
        form["csrf"] = browser.cookies.get(ACCOUNT_CSRF)
        response = await browser.post("/site/excluir-conta", data=form, headers={"Origin":"https://test"})
        assert response.status_code == 200
        assert "Sua conta foi excluída" in response.text
    assert (await client.get("/api/v1/users/me", headers={"Authorization":f"Bearer {tokens['access_token']}"})).status_code == 401
