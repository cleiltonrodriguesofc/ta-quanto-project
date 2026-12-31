"""Read only the public metadata produced by the successful Android build job."""
import asyncio
import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx

RELEASE_URL = (
    "https://raw.githubusercontent.com/cleiltonrodriguesofc/ta-quanto-project/"
    "refs/heads/release/android-preview/android-release.json"
)
FALLBACK_PATH = Path(__file__).resolve().parents[1] / "web" / "android-release.json"
REFRESH_SECONDS = 60


def verified_release(data):
    if not isinstance(data, dict):
        raise ValueError("Invalid release metadata")
    version = data.get("version")
    url = data.get("url")
    if not isinstance(version, str) or not re.fullmatch(r"\d{1,4}\.\d{1,4}\.\d{1,4}", version):
        raise ValueError("Invalid APK version")
    if not isinstance(url, str) or not re.fullmatch(r"https://expo\.dev/artifacts/eas/[A-Za-z0-9_-]+\.apk", url):
        raise ValueError("Invalid APK URL")
    if data.get("filename") != f"taquanto_v{version}.apk":
        raise ValueError("Invalid APK filename")
    if not isinstance(data.get("sha256"), str) or not re.fullmatch(r"[0-9a-f]{64}", data["sha256"]):
        raise ValueError("Invalid APK digest")
    if not isinstance(data.get("commit"), str) or not re.fullmatch(r"[0-9a-f]{40}", data["commit"]):
        raise ValueError("Invalid APK source commit")
    built_at = datetime.fromisoformat(data["built_at"].replace("Z", "+00:00"))
    if built_at.tzinfo is None:
        raise ValueError("Invalid build timestamp")
    return {"version": version, "url": url, "built_at": built_at.astimezone(timezone.utc).isoformat()}


def release_order(release):
    return tuple(map(int, release["version"].split("."))), release["built_at"]


async def _download_release():
    # No credentials or user data are sent to this fixed public URL.
    async with httpx.AsyncClient(timeout=2.0, follow_redirects=False) as client:
        response = await client.get(RELEASE_URL, params={"v": int(time.time() // REFRESH_SECONDS)})
        response.raise_for_status()
        if len(response.content) > 4096:
            raise ValueError("Invalid release metadata size")
        return response.json()


class AndroidReleaseFeed:
    def __init__(self, fallback):
        self._release = verified_release(fallback)
        self._next_refresh = 0.0
        self._lock = asyncio.Lock()

    async def current(self):
        if time.monotonic() >= self._next_refresh:
            async with self._lock:
                if time.monotonic() >= self._next_refresh:
                    try:
                        candidate = verified_release(await _download_release())
                        if release_order(candidate) >= release_order(self._release):
                            self._release = candidate
                    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError):
                        # GitHub outages and malformed manifests must not remove a working APK.
                        pass
                    finally:
                        self._next_refresh = time.monotonic() + REFRESH_SECONDS
        return self._release.copy()


android_release_feed = AndroidReleaseFeed(json.loads(FALLBACK_PATH.read_text("utf-8")))
