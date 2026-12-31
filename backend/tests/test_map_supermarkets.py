import pytest
from app.core.application import map_supermarkets as osm
from app.core.presentation.routers import supermarkets
from tests.conftest import _auth_headers


def test_parse_map_results():
    data = {"elements": [
        {"type": "relation", "id": 1},
        {"type": "node", "id": 12, "lat": -4, "lon": -46, "tags": {"shop": "supermarket", "name": "Mercado A"}},
        {"type": "way", "id": 13, "center": {"lat": -4, "lon": -46}, "tags": {"shop": "convenience", "name": "Mercado B"}},
        {"type": "node", "id": 15, "lat": -4, "lon": -46, "tags": {"shop": "grocery", "name": "Mercearia C"}},
        {"type": "node", "id": 16, "lat": -4, "lon": -46, "tags": {"shop": "general", "name": "Mercearia D"}},
        {"type": "node", "id": 17, "lat": -4, "lon": -46, "tags": {"shop": "clothes", "name": "Loja E"}},
        {"type": "node", "id": 14, "lat": 999, "lon": -46, "tags": {"shop": "supermarket", "name": "Inválido"}},
    ]}
    assert [r["source_id"] for r in osm.parse_results(data)] == ["node:12", "way:13", "node:15", "node:16"]
    assert osm.parse_results({"elements": [{"type": "relation", "id": 1}]}) == []
    with pytest.raises(ValueError):
        osm.parse_results({"elements": []})


@pytest.mark.asyncio
async def test_map_discovery_and_import(client, monkeypatch):
    async def official(name, uf, code):
        assert name == "Buriticupu" and uf == "MA"
        return {"id": "2102325", "name": name, "uf": uf, "key": "buriticupu:MA"}
    async def discover(code):
        assert code == "2102325"
        return [dict(source_id="node:99123", name="Mercado Mapa Teste", address="Rua A", latitude=-4.3, longitude=-46.4),
                dict(source_id="way:99124", name="Mercado Existente Teste", address=None, latitude=-4.3, longitude=-46.4)]
    monkeypatch.setattr(supermarkets, "official_municipality", official)
    monkeypatch.setattr(osm, "discover", discover)
    headers = await _auth_headers(client, "map-discovery@example.com")
    p = {"city_name": "Buriticupu", "state_code": "MA", "municipality_code": "2102325"}
    base = "/api/v1/supermarkets"
    assert (await client.get(base + "/map/search", params=p)).status_code in (401, 403)
    r = await client.post(base + "/", headers=headers, json={**p, "name": "Mercado Existente Teste"})
    assert r.status_code == 201
    r = await client.get(base + "/map/search", headers=headers, params=p)
    assert r.status_code == 200, r.text
    assert [row["status"] for row in r.json()["results"]] == ["available", "possible_duplicate"]
    assert (await client.post(base + "/map/import", headers=headers, json={**p, "source_id": "node:123"})).status_code == 404
    assert (await client.post(base + "/map/import", headers=headers, json={**p, "source_id": "way:99124"})).status_code == 409
    body = {**p, "source_id": "node:99123"}
    r = await client.post(base + "/map/import", headers=headers, json=body)
    assert r.status_code == 200, r.text
    market = r.json()
    assert market["city_key"] == "buriticupu:MA" and market["map_source"] == body["source_id"]
    again = await client.post(base + "/map/import", headers=headers, json=body)
    assert again.json()["id"] == market["id"]
    listed = await client.get(base + "/", params={"city": "buriticupu:MA"})
    assert any(row["id"] == market["id"] and row["map_source"] == body["source_id"] for row in listed.json())
    export = await client.get(base + "/map/export", params={"municipality_code": "2102325"})
    assert export.status_code == 200
    row = next(row for row in export.json()["results"] if row["source_id"] == body["source_id"])
    assert "supermarket_id" not in row and "user_id" not in row
