"""Municipality-scoped OSM discovery; no user coordinates or credentials leave the API."""
import asyncio
import json
import math
import re
import time
import unicodedata
from collections import OrderedDict

import httpx
from fastapi import HTTPException

ENDPOINT = "https://overpass-api.de/api/interpreter"
ATTRIBUTION = "© OpenStreetMap contributors"
LICENSE = "https://www.openstreetmap.org/copyright"
SHOP_TYPES = ("supermarket", "convenience", "grocery", "general")
_cache = OrderedDict()
_lock = asyncio.Lock()
_last_request = -100.0


def normalized_name(name):
    return " ".join(unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower().split())


def parse_results(data):
    elements = data.get("elements") if isinstance(data, dict) else None
    if not isinstance(elements, list) or data.get("remark"):
        raise ValueError("incomplete map response")
    if not any(isinstance(e, dict) and e.get("type") == "relation" and "tags" not in e for e in elements):
        raise ValueError("municipality boundary unavailable")
    result = {}
    for e in elements:
        if not isinstance(e, dict):
            continue
        tags = e.get("tags")
        if not isinstance(tags, dict) or tags.get("shop") not in SHOP_TYPES:
            continue
        name = tags.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 255:
            continue
        kind, eid = e.get("type"), e.get("id")
        if kind not in ("node", "way", "relation") or type(eid) is not int or not 0 < eid < 10**18:
            continue
        center = e.get("center", e)
        if not isinstance(center, dict):
            continue
        lat, lon = center.get("lat"), center.get("lon")
        if type(lat) not in (float, int) or type(lon) not in (float, int):
            continue
        if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        address_parts = [tags.get(k) for k in ("addr:street", "addr:housenumber", "addr:suburb")]
        address = ", ".join(v.strip() for v in address_parts if isinstance(v, str) and v.strip())[:500]
        source_id = f"{kind}:{eid}"
        result[source_id] = dict(source_id=source_id, name=" ".join(name.split()), address=address or None,
                                 latitude=lat, longitude=lon)
    return sorted(result.values(), key=lambda row: normalized_name(row["name"]))[:100]


async def discover(code):
    global _last_request
    if not re.fullmatch(r"[0-9]{7}", code):
        raise HTTPException(422, "Código IBGE inválido.")
    async with _lock:
        now = time.monotonic()
        cached = _cache.get(code)
        if cached and now - cached[0] < 21600:
            _cache.move_to_end(code)
            return cached[1]
        if now - _last_request < 5:
            raise HTTPException(429, "Busca no mapa ocupada. Tente em alguns segundos.")
        _last_request = now
        query = f'''[out:json][timeout:12];
rel["boundary"="administrative"]["admin_level"="8"]["IBGE:GEOCODIGO"="{code}"]->.municipality;
.municipality out ids;
.municipality map_to_area->.municipalityArea;
nwr(area.municipalityArea)["shop"~"^({'|'.join(SHOP_TYPES)})$"]["name"];
out center 101;'''
        try:
            async with httpx.AsyncClient(timeout=18, follow_redirects=False) as client:
                async with client.stream("POST", ENDPOINT, data={"data": query},
                                         headers={"User-Agent": "TaQuanto/1.1 (municipality supermarket search)"}) as response:
                    response.raise_for_status()
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        raw.extend(chunk)
                        if len(raw) > 2_000_000:
                            raise ValueError("map response too large")
            rows = parse_results(json.loads(raw))
        except (httpx.HTTPError, ValueError, TypeError, OverflowError):
            raise HTTPException(503, "Mapa indisponível para esta cidade. Você ainda pode cadastrar manualmente.") from None
        _cache[code] = (time.monotonic(), rows)
        _cache.move_to_end(code)
        while len(_cache) > 128:
            _cache.popitem(last=False)
        return rows
