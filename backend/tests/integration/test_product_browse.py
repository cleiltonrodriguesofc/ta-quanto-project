"""The Products tab browses the national catalog without leaking remote prices."""
from datetime import datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import settings
from app.core.infrastructure.database.models import PriceModel, ProductModel, SupermarketModel


@pytest.mark.asyncio
async def test_browse_catalog_prioritizes_current_local_prices(engine, client, monkeypatch):
    monkeypatch.setattr(settings, "product_image_allowed_hosts", "example.com")
    tag = uuid4().hex[:10]
    codes = [f"browse-{tag}-{i}" for i in range(6)]
    ac, ac2, ma = (str(uuid4()) for _ in range(3))
    photo = "https://example.com/cafe.jpg"
    now = datetime.utcnow()
    session = async_sessionmaker(engine, expire_on_commit=False)
    async with session() as db:
        db.add_all([
            SupermarketModel(id=ac, name="Mercado A", city_key="xapuri:AC"),
            SupermarketModel(id=ac2, name="Mercado B", city_key="xapuri:AC"),
            SupermarketModel(id=ma, name="Mercado C", city_key="buriticupu:MA"),
            ProductModel(barcode=codes[0], name=f"Açúcar {tag}", brand="São João"),
            ProductModel(barcode=codes[1], name=f"Café {tag}", image_url=photo),
            ProductModel(barcode=codes[2], name=f"Zebra {tag}"),
            ProductModel(barcode=codes[3], name=f"Água {tag}"),
            ProductModel(barcode=codes[5], name="Produto desconhecido"),
        ])
        await db.flush()
        db.add_all([
            PriceModel(barcode=codes[1], product_name=f"Café {tag}", price=1, supermarket="Mercado A", supermarket_id=ac, created_at=now-timedelta(days=10)),
            PriceModel(barcode=codes[1], product_name=f"Café {tag}", price=9, supermarket="Mercado A", supermarket_id=ac, created_at=now),
            PriceModel(barcode=codes[1], product_name=f"Café {tag}", price=8, supermarket="Mercado B", supermarket_id=ac2, created_at=now),
            PriceModel(barcode=codes[2], product_name=f"Zebra {tag}", price=3, supermarket="Mercado A", supermarket_id=ac, created_at=now),
            PriceModel(barcode=codes[0], product_name=f"Açúcar {tag}", price=4, supermarket="Mercado C", supermarket_id=ma, created_at=now),
            # Pre-catalog entry: visible from either municipality, priced only in MA.
            PriceModel(barcode=codes[4], product_name=f"Feijão {tag}", price=5, supermarket="Mercado C", supermarket_id=ma, created_at=now),
            # Unlinked historical prices cannot be attributed to any city.
            PriceModel(barcode=codes[3], product_name=f"Água {tag}", price=1, supermarket="Mercado sem cidade", created_at=now),
        ])
        await db.commit()

    async def browse(city=None, **params):
        response = await client.get("/api/v1/products/browse", params={"q": tag, **({"city": city} if city else {}), **params})
        assert response.status_code == 200, response.text
        return response.json()

    try:
        xapuri = await browse("xapuri:AC")
        assert [p["barcode"] for p in xapuri] == [codes[i] for i in (1, 2, 0, 3, 4)]
        assert xapuri[0]["best_price"] == 8
        assert xapuri[0]["supermarket"] == "Mercado B"
        assert xapuri[0]["image_url"] == photo
        assert all(p["best_price"] is None and p["supermarket"] is None for p in xapuri[2:])

        buriticupu = await browse("buriticupu:MA")
        assert [p["barcode"] for p in buriticupu] == [codes[i] for i in (0, 4, 3, 1, 2)]
        assert [p["best_price"] for p in buriticupu] == [4, 5, None, None, None]
        cafe = next(p for p in buriticupu if p["barcode"] == codes[1])
        assert cafe["image_url"] == photo and cafe["supermarket"] is None

        assert await browse("xapuri:AC", limit=2) == xapuri[:2]
        assert await browse("xapuri:AC", limit=2, offset=2) == xapuri[2:4]
        assert [p["barcode"] for p in await browse("xapuri:AC", limit=2, offset=4)] == [codes[4]]
        assert [p["barcode"] for p in await browse("buriticupu:MA", q=f"CAFE {tag}")] == [codes[1]]
        assert any(p["barcode"] == codes[0] for p in await browse("xapuri:AC", q="SAO JOAO"))
        assert all(p["best_price"] is None for p in await browse())
        assert await browse("xapuri:AC", q=codes[5]) == []

        # A scan in Buriticupu returns the same shared metadata but no Xapuri price.
        scan = await client.get(f"/api/v1/products/{codes[1]}", params={"city": "buriticupu:MA"})
        assert scan.status_code == 200
        assert scan.json()["image_url"] == photo and scan.json()["avg_price"] is None
    finally:
        async with session() as db:
            await db.execute(delete(PriceModel).where(PriceModel.barcode.in_(codes)))
            await db.execute(delete(ProductModel).where(ProductModel.barcode.in_(codes)))
            await db.execute(delete(SupermarketModel).where(SupermarketModel.id.in_([ac, ac2, ma])))
            await db.commit()
