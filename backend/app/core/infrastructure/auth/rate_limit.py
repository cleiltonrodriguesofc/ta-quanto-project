"""Bounded, process-local pilot limits; use shared gateway limits for multiple workers."""
from collections import OrderedDict, deque
from time import monotonic
from fastapi import HTTPException, Request

_windows: OrderedDict = OrderedDict()
MAX_KEYS = 8192


def _hit(key: tuple, limit: int, window: int) -> None:
    now = monotonic()
    if key not in _windows:
        if len(_windows) >= MAX_KEYS:
            # Fail closed until the oldest window has expired.
            oldest, entries = next(iter(_windows.items()))
            if entries and now - entries[-1] < 3600:
                raise HTTPException(429, "Muitas solicitações. Tente mais tarde.")
            _windows.pop(oldest)
        _windows[key] = deque()
    entries = _windows[key]
    while entries and now - entries[0] >= window:
        entries.popleft()
    if len(entries) >= limit:
        raise HTTPException(429, "Muitas solicitações. Tente mais tarde.",
                            headers={"Retry-After": str(max(1, int(window - (now - entries[0]))))})
    entries.append(now)
    _windows.move_to_end(key)


def limit_auth(request: Request, action: str, email: str, limit: int = 10, window: int = 900) -> None:
    # Do not trust a client-supplied X-Forwarded-For header.
    host = request.client.host if request.client else "unknown"
    _hit((action, "ip", host), 100, window)
    _hit((action, "email", email), limit, window)
