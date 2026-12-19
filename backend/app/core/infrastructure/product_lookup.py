"""On-demand lookup adapters for free product catalogs."""
import asyncio
import logging
import re
from time import monotonic

import httpx

from app.config import settings

logger = logging.getLogger("taquanto.product_lookup")
OSCBR_API = "https://gtin.rscsistemas.com.br/api/v3"
FACTS_SOURCES = {
    "food": "openfoodfacts",
    "beauty": "openbeautyfacts",
    "petfood": "openpetfoodfacts",
    "product": "openproductsfacts",
}
_token_lock = asyncio.Lock()
_token = ""
_token_until = 0.0


def _valid_gtin(barcode: str) -> bool:
    if not re.fullmatch(r"(?:[0-9]{8}|[0-9]{12,14})", barcode):
        return False
    total = sum(int(digit) * (3 if index % 2 == 0 else 1)
                for index, digit in enumerate(reversed(barcode[:-1])))
    return (total + int(barcode[-1])) % 10 == 0


async def _oscbr_token(client: httpx.AsyncClient) -> str:
    global _token, _token_until
    async with _token_lock:
        if monotonic() < _token_until:
            return _token
        response = await client.post(
            f"{OSCBR_API}/oauth/token",
            auth=(settings.oscbr_username, settings.oscbr_password),
            content=b"",
            headers={"Accept": "application/json"},
        )
        response.raise_for_status()
        payload = response.json()
        _token = payload.get("access_token") or payload["token"]
        _token_until = monotonic() + max(0, int(payload["expires_in"]) - 60)
        return _token


def _text(value):
    return value.strip() if isinstance(value, str) and value.strip() else None


UNKNOWN_PRODUCT_NAMES = ("produto desconhecido", "unknown product")


def is_identified_product_name(name, barcode: str) -> bool:
    name = _text(name)
    return bool(name and name.lower() not in UNKNOWN_PRODUCT_NAMES and name != barcode)


def _product(name, brand, image_url, categories, source, license_name):
    name = _text(name)
    if not name:
        return None
    return {
        "name": name[:255],
        "brand": (_text(brand) or "")[:255] or None,
        "image_url": _text(image_url),
        "categories": [category for category in categories if _text(category)],
        "source": source,
        "license": license_name,
    }


async def _facts(client, barcode):
    response = await client.get(
        f"https://world.openfoodfacts.org/api/v3/product/{barcode}",
        params={
            "product_type": "all",
            "fields": "product_type,product_name,product_name_pt,brands,image_url,image_front_small_url,categories_tags",
        },
        follow_redirects=True,
    )
    response.raise_for_status()
    data = response.json().get("product") or {}
    source = FACTS_SOURCES.get(data.get("product_type"))
    if not source:
        hostname = response.url.host or ""
        source = next((item for item in FACTS_SOURCES.values() if hostname.endswith(f".{item}.org")), "openfoodfacts")
    return _product(
        data.get("product_name_pt") or data.get("product_name"), data.get("brands"),
        data.get("image_front_small_url") or data.get("image_url"),
        data.get("categories_tags") or [], source, "ODbL/DbCL; images CC BY-SA",
    )


async def _prodbr(client, barcode):
    response = await client.get(f"https://prodbr.thenorian.com/api/v1/barcode/{barcode}")
    response.raise_for_status()
    data = response.json()
    category = data.get("category") or {}
    return _product(data.get("name"), data.get("brand"), None, [category.get("path")], "prodbr", "ODbL")


async def _oscbr(client, barcode):
    global _token_until
    token = await _oscbr_token(client)
    response = await client.get(
        f"{OSCBR_API}/gtin/{barcode}",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
    )
    if response.status_code == 401 and token == _token:
        _token_until = 0.0
    response.raise_for_status()
    data = response.json()
    # Image endpoints require credentials and cannot be loaded directly by the app.
    return _product(data.get("nome_acento") or data.get("nome"), data.get("marca"),
                    None, [data.get("categoria")], "oscbr", "OSCBR data terms")


async def _si5(client, barcode):
    response = await client.get(
        f"https://global.si5.com.br/api/produtos/{barcode}",
        headers={"Authorization": f"Bearer {settings.si5_api_token}", "Accept": "application/json"},
    )
    response.raise_for_status()
    data = response.json()
    return _product(data.get("produto"), data.get("marca"), None,
                    [data.get("categoria")], "si5", "SI5 Global catalog license 1.0")


async def lookup_free_product(client: httpx.AsyncClient, barcode: str) -> dict | None:
    if not re.fullmatch(r"[0-9]{8,14}", barcode):
        return None
    providers = []
    if _valid_gtin(barcode):
        if settings.oscbr_username and settings.oscbr_password:
            providers.append(_oscbr)
        if settings.si5_api_token:
            providers.append(_si5)
    async def query(provider):
        try:
            async with asyncio.timeout(2.5):
                product = await provider(client, barcode)
            if product and is_identified_product_name(product["name"], barcode):
                return product
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code != 404:
                logger.info("%s returned HTTP %s", provider.__name__, exc.response.status_code)
        except (TimeoutError, httpx.RequestError, ValueError, TypeError, KeyError, AttributeError):
            logger.info("%s lookup unavailable", provider.__name__)
        return None

    async def first_valid(group):
        tasks = [asyncio.create_task(query(provider)) for provider in group]
        try:
            for task in asyncio.as_completed(tasks):
                result = await task
                if result is not None:
                    return result
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
        return None

    # Public catalogs race first; only use metered credentials after both miss.
    public = await first_valid([_facts, _prodbr])
    return public if public is not None else await first_valid(providers)
