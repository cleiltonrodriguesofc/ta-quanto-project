import json
from unittest.mock import AsyncMock

import httpx
import pytest

from app.core.infrastructure import android_release as releases


def manifest(version, suffix="a", built_at="2026-12-30T22:51:53.044Z"):
    return {
        "version": version,
        "url": f"https://expo.dev/artifacts/eas/{suffix}.apk",
        "filename": f"taquanto_v{version}.apk",
        "sha256": "0" * 64,
        "commit": "1" * 40,
        "built_at": built_at,
    }


@pytest.mark.asyncio
async def test_release_automatically_updates_and_keeps_last_good_version(monkeypatch):
    feed = releases.AndroidReleaseFeed(manifest("1.1.5"))
    updated = manifest("1.1.6", "new")
    bad = {**manifest("9.9.9"), "url": "https://unsafe.example/anything.apk"}
    download = AsyncMock(side_effect=[updated, httpx.ConnectError("offline"), bad, manifest("1.1.4"), manifest("1.1.6", "newer", "2026-12-31T01:00:00.000Z")])
    monkeypatch.setattr(releases, "_download_release", download)
    assert (await feed.current())["url"] == updated["url"]
    assert (await feed.current())["version"] == "1.1.6"
    assert download.await_count == 1  # cache keeps the website fast
    for _ in range(3):
        feed._next_refresh = 0
        assert (await feed.current())["url"] == updated["url"]
    feed._next_refresh = 0
    assert (await feed.current())["url"].endswith("/newer.apk")


@pytest.mark.asyncio
async def test_initial_release_available_with_github_unreachable(monkeypatch):
    fallback = json.loads(releases.FALLBACK_PATH.read_text("utf-8"))
    feed = releases.AndroidReleaseFeed(fallback)
    monkeypatch.setattr(releases, "_download_release", AsyncMock(side_effect=httpx.ConnectError("offline")))
    assert (await feed.current())["url"] == fallback["url"]
    assert (await feed.current())["version"] == fallback["version"]


@pytest.mark.parametrize("field,value", [
    ("version", "1.1"), ("sha256", "invalid"), ("filename", "not.apk"),
    ("commit", "invalid"), ("built_at", "today"),
    ("url", "https://expo.dev.evil.example/artifacts/eas/abc.apk"),
])
def test_invalid_metadata_cannot_replace_apk(field,value):
    candidate = {**manifest("1.1.5"), field: value}
    with pytest.raises(ValueError):
        releases.verified_release(candidate)
