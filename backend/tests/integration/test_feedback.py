from uuid import uuid4

import bcrypt
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import settings
from app.main import app
from app.core.infrastructure.database.models import FeedbackModel
from app.core.presentation.routers.web_portal import CSRF
from tests.conftest import _register_user


@pytest.mark.asyncio
async def test_feedback_auth_validation_idempotency_limit_and_account_deletion(client, engine):
    url = "/api/v1/users/me/feedback"
    tokens = await _register_user(client, "feedback-flow@example.com")
    headers = {"Authorization": "Bearer " + tokens["access_token"]}
    owner = (await client.get("/api/v1/users/me", headers=headers)).json()["id"]
    body = {"category": "suggestion", "message": "  Melhorem a busca.  ",
            "request_id": str(uuid4()), "expected_user_id": owner}
    assert (await client.post(url, json=body)).status_code in (401, 403)
    for invalid in ({"category": "other"}, {"message": "   "}, {"message": "x" * 1001}, {"user_id": owner}):
        assert (await client.post(url, json={**body, **invalid}, headers=headers)).status_code == 422
    assert (await client.post(url, json={**body, "expected_user_id": str(uuid4())}, headers=headers)).status_code == 409
    created = await client.post(url, json=body, headers=headers)
    assert created.status_code == 201, created.text
    retry = await client.post(url, json=body, headers=headers)
    assert retry.status_code == 201 and retry.json() == created.json()
    assert (await client.post(url, json={**body, "message": "Outra"}, headers=headers)).status_code == 409
    async with async_sessionmaker(engine)() as db:
        row = await db.get(FeedbackModel, created.json()["id"])
        assert row.user_id == owner and row.message == "Melhorem a busca."
    for _ in range(4):
        assert (await client.post(url, json={**body, "request_id": str(uuid4()), "category": "compliment"}, headers=headers)).status_code == 201
    assert (await client.post(url, json={**body, "request_id": str(uuid4())}, headers=headers)).status_code == 429
    assert (await client.post(url, json=body, headers=headers)).status_code == 201
    assert (await client.post("/api/v1/users/me/delete", json={"expected_user_id": owner, "confirmation": "EXCLUIR"}, headers=headers)).status_code == 204
    async with async_sessionmaker(engine)() as db:
        assert await db.scalar(select(func.count()).select_from(FeedbackModel).where(FeedbackModel.user_id == owner)) == 0


@pytest.mark.asyncio
async def test_feedback_private_admin_read_and_csrf(client, engine, monkeypatch):
    monkeypatch.setattr(settings, "admin_web_username", "feedback-operator")
    monkeypatch.setattr(settings, "admin_web_password_hash", bcrypt.hashpw(b"feedback-password", bcrypt.gensalt()).decode())
    monkeypatch.setattr(settings, "admin_web_origin", "https://test")
    tokens = await _register_user(client, "feedback-admin@example.com")
    headers = {"Authorization": "Bearer " + tokens["access_token"]}
    owner = (await client.get("/api/v1/users/me", headers=headers)).json()["id"]
    message = "<script>feedback-only</script>"
    sent = await client.post("/api/v1/users/me/feedback", json={
        "category": "compliment", "message": message, "request_id": str(uuid4()), "expected_user_id": owner,
    }, headers=headers)
    assert sent.status_code == 201
    row_id = sent.json()["id"]
    review = f"/admin/feedback/{row_id}/review"
    assert "feedback-only" not in (await client.get("/site")).text
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as browser:
        assert (await browser.post(review, headers=headers, data={"csrf": "invalid"})).status_code == 303
        await browser.get("/admin/login")
        signed = await browser.post("/admin/login", data={
            "username": "feedback-operator", "password": "feedback-password", "csrf": browser.cookies.get(CSRF),
        }, headers={"Origin": "https://test"})
        assert signed.status_code == 303
        page = await browser.get("/admin")
        assert "Sugestões e elogios" in page.text
        assert "&lt;script&gt;feedback-only&lt;/script&gt;" in page.text and message not in page.text
        assert (await browser.post(review, data={"csrf": "invalid"})).status_code == 403
        result = await browser.post(review, data={"csrf": browser.cookies.get(CSRF)}, headers={"Origin": "https://test"})
        assert result.status_code == 303
        async with async_sessionmaker(engine)() as db:
            assert (await db.get(FeedbackModel, row_id)).reviewed_at is not None
