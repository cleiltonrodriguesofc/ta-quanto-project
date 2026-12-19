import pytest
from tests.conftest import _register_user
from app.core.presentation.routers.packaging_ocr import suggest


def test_suggestions():
    assert suggest("Marca: Fazenda\nExtrato de tomate\n300 g\nLote 123") == {
        "name": "Extrato de tomate 300 g", "brand": "Fazenda"}
    assert suggest("12345\n200 g")["name"] is None


@pytest.mark.asyncio
async def test_photo_requires_account_and_real_image(client):
    url = "/api/v1/products/recognize"
    assert (await client.post(url, json={"image": "abcd"})).status_code in (401, 403)
    tokens = await _register_user(client, "photo@example.com")
    response = await client.post(url, json={"image": "abcd"},
                                 headers={"Authorization": "Bearer " + tokens["access_token"]})
    assert response.status_code == 422
