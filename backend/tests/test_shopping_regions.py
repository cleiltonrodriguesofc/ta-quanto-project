import pytest
from tests.conftest import _auth_headers
from app.core.application.regions import city_key
from app.core.presentation.routers.shopping import optimize

def test_city_normalization_and_strategies():
    assert city_key(" São José ", "AC") == "sao-jose:AC"
    assert city_key("São José", "MA") != city_key("São José", "AC")
    def entry(store, price):
        return {"store_id": store, "unit_cents": price}
    options = {"a": [entry("x", 100), entry("y", 200)], "b": [entry("x", 400), entry("y", 200)]}
    plans, missing, skipped = optimize(options, {"a": 2, "b": 1})
    assert not missing and not skipped
    assert plans["single"]["total_cents"] == 600
    assert plans["two"]["total_cents"] == plans["split"]["total_cents"] == 400
    assert optimize({"a": []}, {"a": 1})[1] == ["a"]

@pytest.mark.asyncio
async def test_regional_shopping_and_private_history(client):
    hdr = await _auth_headers(client, "region-shopping@example.com")
    other = await _auth_headers(client, "region-other@example.com")
    async def store(city, uf, name):
        r = await client.post("/api/v1/supermarkets/", headers=hdr, json={"name": name, "city_name": city, "state_code": uf})
        assert r.status_code == 201, r.text
        return r.json()["id"]
    x = await store("Xapuri", "AC", "Regional Test A")
    y = await store("Xapuri", "AC", "Regional Test B")
    z = await store("Buriticupu", "MA", "Regional Test A")
    async def price(store_id, city, name, barcode, value):
        r = await client.post("/api/v1/prices/", headers=hdr, json={"barcode":barcode,"product_name":"Produto "+barcode,"supermarket":name,"supermarket_id":store_id,"city_key":city,"price":value})
        assert r.status_code in (200, 201), r.text
    for i, barcode in enumerate(["9912345678901","9912345678902"]):
        await price(x,"xapuri:AC","Regional Test A",barcode,[2,8][i])
        await price(y,"xapuri:AC","Regional Test B",barcode,[5,3][i])
        await price(z,"buriticupu:MA","Regional Test A",barcode,1)
    r = await client.get("/api/v1/supermarkets/", params={"city":"xapuri:AC"})
    assert x in {s["id"] for s in r.json()} and z not in {s["id"] for s in r.json()}
    r = await client.post("/api/v1/shopping/compare", headers=hdr, json={"city":"xapuri:AC","items":[{"barcode":b,"quantity":1} for b in ["9912345678901","9912345678902"]]})
    assert r.status_code==200,r.text
    q=r.json()
    assert q["plans"]["single"]["total_cents"]==800
    assert q["plans"]["split"]["total_cents"]==500
    assert {l["store_id"] for l in q["plans"]["split"]["lines"]}=={x,y}
    body={"quote_id":q["quote_id"],"strategy":"split","paid_cents":550,"all_items_purchased":True}
    assert (await client.post("/api/v1/shopping/complete",headers=other,json=body)).status_code==404
    r=await client.post("/api/v1/shopping/complete",headers=hdr,json=body)
    assert r.status_code==200,r.text
    assert r.json()["difference_cents"]==250
    replay=await client.post("/api/v1/shopping/complete",headers=hdr,json=body)
    assert replay.json()["id"]==r.json()["id"]
    hist=await client.get("/api/v1/shopping/history",headers=hdr)
    assert hist.json()["purchase_count"]==1 and hist.json()["difference_cents"]==250
    assert (await client.get("/api/v1/shopping/history",headers=other)).json()["purchase_count"]==0
    missing=await client.post("/api/v1/shopping/compare",headers=hdr,json={"city":"xapuri:AC","items":[{"barcode":"unknown-region-test","quantity":1}]})
    assert missing.json()["quote_id"] is None


@pytest.mark.asyncio
async def test_official_municipality_code_and_invalid_name(monkeypatch):
    from app.core.application import regions
    from fastapi import HTTPException
    async def fake(uf):
        assert uf == "AC"
        return [{"id":"1200708","name":"Xapuri","uf":"AC","key":"xapuri:AC"}]
    monkeypatch.setattr(regions, "municipalities", fake)
    assert (await regions.official_municipality("Xapuri", "AC", "1200708"))["id"] == "1200708"
    with pytest.raises(HTTPException) as error:
        await regions.official_municipality("Xapuri", "AC", "1200000")
    assert error.value.status_code == 422
