import httpx
import pytest

from app.core.infrastructure import product_lookup


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("host", "payload", "expected_source"),
    [
        ("world.openfoodfacts.org", {"product": {"product_type": "petfood", "product_name": "Ração"}}, "openpetfoodfacts"),
        ("world.openfoodfacts.org", {"product": {"product_type": "product", "product_name": "Sabão"}}, "openproductsfacts"),
        ("prodbr.thenorian.com", {"name": "Café", "price": 15.90}, "prodbr"),
        ("gtin.rscsistemas.com.br", {"nome_acento": "Café"}, "oscbr"),
        ("global.si5.com.br", {"produto": "Café", "preco_medio": 15.90}, "si5"),
    ],
)
async def test_free_catalog_fallback(monkeypatch, host, payload, expected_source):
    monkeypatch.setattr(product_lookup.settings, "oscbr_username", "test")
    monkeypatch.setattr(product_lookup.settings, "oscbr_password", "test")
    monkeypatch.setattr(product_lookup.settings, "si5_api_token", "si5-test")
    monkeypatch.setattr(product_lookup, "_token_until", 0.0)

    def handler(request):
        if request.url.path.endswith("/oauth/token"):
            assert request.headers["Authorization"].startswith("Basic ")
            return httpx.Response(200, json={"access_token": "oscbr-test", "expires_in": 3600})
        if request.url.host == host:
            if expected_source == "oscbr":
                assert request.headers["Authorization"] == "Bearer oscbr-test"
            if expected_source == "si5":
                assert request.headers["Authorization"] == "Bearer si5-test"
            return httpx.Response(200, json=payload)
        return httpx.Response(429 if request.url.host == "prodbr.thenorian.com" else 404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await product_lookup.lookup_free_product(client, "7891000325858")

    assert result["name"]
    assert result["source"] == expected_source
    assert "price" not in result


@pytest.mark.asyncio
async def test_missing_optional_credentials_skip_authenticated_providers(monkeypatch):
    monkeypatch.setattr(product_lookup.settings, "oscbr_username", "")
    monkeypatch.setattr(product_lookup.settings, "si5_api_token", "")
    hosts = []

    def handler(request):
        hosts.append(request.url.host)
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await product_lookup.lookup_free_product(client, "7891000325858")

    assert result is None
    assert hosts == ["world.openfoodfacts.org", "prodbr.thenorian.com"]


@pytest.mark.asyncio
async def test_generic_product_name_does_not_stop_fallback(monkeypatch):
    monkeypatch.setattr(product_lookup.settings, "oscbr_username", "")
    monkeypatch.setattr(product_lookup.settings, "si5_api_token", "")
    hosts = []

    def handler(request):
        hosts.append(request.url.host)
        if request.url.host == "world.openfoodfacts.org":
            return httpx.Response(200, json={"product": {"product_name": "Produto Desconhecido"}})
        return httpx.Response(200, json={"name": "Feijão"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await product_lookup.lookup_free_product(client, "7891000325858")

    assert result["name"] == "Feijão"
    assert hosts == ["world.openfoodfacts.org", "prodbr.thenorian.com"]
