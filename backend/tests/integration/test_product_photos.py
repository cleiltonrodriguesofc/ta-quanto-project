import base64
import io

from PIL import Image
from fastapi import HTTPException
import pytest

from app.core.infrastructure.product_photos import compress_photo
from app.core.presentation.routers import prices
from tests.conftest import _register_user, _post_price_with_test_store


def test_photo_compression_preserves_aspect_and_removes_metadata():
    source = io.BytesIO()
    Image.new("RGB", (2400, 1200), "red").save(source, format="JPEG")
    result = compress_photo(base64.b64encode(source.getvalue()).decode())
    with Image.open(io.BytesIO(result)) as photo:
        assert photo.size == (1600, 800)
        assert photo.format == "JPEG"
        assert not photo.getexif()
    assert len(result) <= 1_000_000
    with pytest.raises(HTTPException):
        compress_photo("not a photo")


@pytest.mark.asyncio
async def test_photo_attaches_to_owned_price_and_shared_catalog(client, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "product_image_allowed_hosts", "example.com")
    async def upload(encoded):
        assert encoded == "abcd"
        return "https://example.com/photo.jpg"

    monkeypatch.setattr(prices, "store_product_photo", upload)
    a = await _register_user(client, "photo-owner@example.com")
    b = await _register_user(client, "photo-other@example.com")
    ha = {"Authorization": "Bearer " + a["access_token"]}
    hb = {"Authorization": "Bearer " + b["access_token"]}
    barcode = "7894445552221"
    report = await _post_price_with_test_store(client, headers=ha, json={
        "product_name": "Produto foto", "barcode": barcode, "price": 8.50, "supermarket": "Mercado"
    })
    assert report.status_code == 201
    route = "/api/v1/prices/" + report.json()["id"] + "/photo"
    assert (await client.post(route, headers=hb, json={"image": "abcd"})).status_code == 404
    # Another user has reported the same product at a different store before the photo exists.
    other_report = await _post_price_with_test_store(client, headers=hb, json={
        "product_name": "Produto foto", "barcode": barcode, "price": 9.00, "supermarket": "Outro mercado"
    })
    assert other_report.status_code == 201
    before = (await client.get("/api/v1/users/me", headers=hb)).json()["recent_contributions"]
    assert before[0]["image_url"] is None
    saved = await client.post(route, headers=ha, json={"image": "abcd"})
    assert saved.status_code == 200
    assert saved.json()["image_url"] == "https://example.com/photo.jpg"
    catalog = await client.get("/api/v1/products/" + barcode)
    assert catalog.json()["image_url"] == "https://example.com/photo.jpg"
    owner_profile = (await client.get("/api/v1/users/me", headers=ha)).json()
    other_profile = (await client.get("/api/v1/users/me", headers=hb)).json()
    assert [item["id"] for item in owner_profile["recent_contributions"]] == [report.json()["id"]]
    assert [item["id"] for item in other_profile["recent_contributions"]] == [other_report.json()["id"]]
    # Both private histories resolve the public catalogue image, not another user's prices.
    assert owner_profile["recent_contributions"][0]["image_url"] == "https://example.com/photo.jpg"
    assert other_profile["recent_contributions"][0]["image_url"] == "https://example.com/photo.jpg"
    assert other_profile["recent_contributions"][0]["price"] == 9.0


@pytest.mark.asyncio
@pytest.mark.parametrize("head_status", [200, 405, 403])
async def test_missing_photo_bucket_is_provisioned_and_public_url_checked(monkeypatch, head_status):
    import httpx
    from app.core.infrastructure import product_photos
    from app.config import settings
    monkeypatch.setattr(settings, "supabase_url", "https://project.example.com")
    monkeypatch.setattr(settings, "supabase_secret_key", "sb_secret_test")
    monkeypatch.setattr(settings, "supabase_product_photo_bucket", "product-photos")
    monkeypatch.setattr(product_photos, "_ready_bucket", None)
    state = {"created": False, "public_checked": False}
    def handler(request):
        path = request.url.path
        if path == "/storage/v1/bucket/product-photos":
            return httpx.Response(200, json={"public": True}) if state["created"] else httpx.Response(404)
        if path == "/storage/v1/bucket":
            assert request.method == "POST"
            import json
            body = json.loads(request.content)
            assert body["public"] and body["allowed_mime_types"] == ["image/jpeg"]
            state["created"] = True
            return httpx.Response(200)
        if path.startswith("/storage/v1/object/public/"):
            assert "apikey" not in request.headers
            if request.method == "HEAD":
                if head_status == 200:
                    state["public_checked"] = True
                return httpx.Response(head_status)
            assert request.method == "GET" and request.headers["Range"] == "bytes=0-0"
            state["public_checked"] = True
            return httpx.Response(206)
        assert path.startswith("/storage/v1/object/product-photos/")
        assert request.headers["apikey"] == "sb_secret_test"
        return httpx.Response(200)
    original = httpx.AsyncClient
    monkeypatch.setattr(product_photos.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(handler), **kw))
    source = io.BytesIO()
    Image.new("RGB", (32, 32), "red").save(source, format="JPEG")
    url = await product_photos.store_product_photo(base64.b64encode(source.getvalue()).decode())
    assert state == {"created": True, "public_checked": True}
    assert url.startswith("https://project.example.com/storage/v1/object/public/product-photos/")


@pytest.mark.asyncio
async def test_photo_recovers_a_legacy_price_without_catalog_product(client, engine, monkeypatch):
    from sqlalchemy import delete
    from sqlalchemy.ext.asyncio import async_sessionmaker
    from app.config import settings
    from app.core.infrastructure.database.models import ProductModel
    monkeypatch.setattr(settings, "product_image_allowed_hosts", "example.com")

    async def upload(_encoded):
        return "https://example.com/legacy.jpg"

    monkeypatch.setattr(prices, "store_product_photo", upload)
    user = await _register_user(client, "legacy-photo@example.com")
    headers = {"Authorization": "Bearer " + user["access_token"]}
    barcode = "7894445552222"
    report = await _post_price_with_test_store(client, headers=headers, json={
        "product_name": "Produto legado", "barcode": barcode, "price": 12, "supermarket": "Mercado"
    })
    assert report.status_code == 201
    # Simulate a contribution created before the national catalogue existed.
    async with async_sessionmaker(engine)() as db:
        await db.execute(delete(ProductModel).where(ProductModel.barcode == barcode))
        await db.commit()
    saved = await client.post("/api/v1/prices/" + report.json()["id"] + "/photo", headers=headers, json={"image":"abcd"})
    assert saved.status_code == 200
    result = await client.get("/api/v1/products/browse", params={"q":barcode,"city":"buriticupu:MA"})
    assert result.status_code == 200
    assert result.json()[0]["image_url"] == "https://example.com/legacy.jpg"
    assert result.json()[0]["best_price"] is None
