"""Access-key login (spec 6.1, 6.3, 6.4).

The notebook prints a link like ``https://xxx.trycloudflare.com/?key=...``. Opening it
sets an HttpOnly session cookie; every other request needs that cookie.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import secrets
import threading
import time
from collections import deque
from collections.abc import Awaitable, Callable

from fastapi import Request, Response
from fastapi.responses import HTMLResponse, JSONResponse

COOKIE_NAME = "khmervox_session"
COOKIE_MAX_AGE_SEC = 7 * 24 * 3600
BLOCKED_MESSAGE = "Wrong key too many times. Wait 10 minutes and try again."


def session_token(access_key: str) -> str:
    """Cookie value derived from the key, so the key itself is never stored in the browser."""
    return hmac.new(access_key.encode(), b"khmervox-session-v1", hashlib.sha256).hexdigest()


def client_ip(request: Request) -> str:
    # The server listens on localhost only, so every request comes through cloudflared,
    # which sets CF-Connecting-IP to the real client address.
    return request.headers.get("cf-connecting-ip") or (request.client.host if request.client else "?")


class FailureLimiter:
    """Blocks an IP after too many wrong keys within a time window."""

    def __init__(
        self,
        max_failures: int,
        window_sec: float,
        block_sec: float,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.max_failures = max_failures
        self.window_sec = window_sec
        self.block_sec = block_sec
        self._clock = clock
        self._failures: dict[str, deque[float]] = {}
        self._blocked_until: dict[str, float] = {}
        self._lock = threading.Lock()

    def is_blocked(self, ip: str) -> bool:
        with self._lock:
            until = self._blocked_until.get(ip)
            if until is None:
                return False
            if self._clock() >= until:
                del self._blocked_until[ip]
                return False
            return True

    def record_failure(self, ip: str) -> bool:
        """Record a wrong key. Returns True if the IP is now blocked."""
        now = self._clock()
        with self._lock:
            q = self._failures.setdefault(ip, deque())
            q.append(now)
            while q and now - q[0] > self.window_sec:
                q.popleft()
            if len(q) >= self.max_failures:
                self._blocked_until[ip] = now + self.block_sec
                q.clear()
                return True
            return False

    def reset(self, ip: str) -> None:
        with self._lock:
            self._failures.pop(ip, None)


def _page(title: str, message: str, status: int) -> HTMLResponse:
    body = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KhmerVox · {html.escape(title)}</title>
<style>
body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f7fb;color:#1a1b23;
font-family:system-ui,-apple-system,'Segoe UI',sans-serif}}
@media (prefers-color-scheme:dark){{body{{background:#0f1115;color:#e6e7ec}}
.card{{background:#181b22;border-color:#2a2e38}}}}
.card{{max-width:440px;margin:20px;padding:28px;background:#fff;border:1px solid #e4e4ec;border-radius:8px}}
h1{{margin:0 0 8px;font-size:20px}}p{{margin:0;line-height:1.5;opacity:.8}}
</style></head>
<body><div class="card"><h1>{html.escape(title)}</h1><p>{html.escape(message)}</p></div></body></html>"""
    return HTMLResponse(body, status_code=status, headers={"Cache-Control": "no-store"})


def _login_page(token: str, secure: bool) -> HTMLResponse:
    # A redirect (303) would not work here: the link is opened from colab.research.google.com,
    # and browsers do not send a SameSite=Strict cookie on the rest of a cross-site navigation.
    # Navigating again from this page is same-site, so the new cookie is sent with it.
    body = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0;url=/"><title>KhmerVox</title>
<script>location.replace('/' + location.hash);</script></head><body>Signing in…</body></html>"""
    response = HTMLResponse(body, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=COOKIE_MAX_AGE_SEC,
        httponly=True,
        secure=secure,
        samesite="strict",
        path="/",
    )
    return response


def _wants_html(request: Request) -> bool:
    return request.method == "GET" and "text/html" in request.headers.get("accept", "")


def make_auth_middleware(
    access_key: str, limiter: FailureLimiter, cookie_secure: bool
) -> Callable[[Request, Callable[[Request], Awaitable[Response]]], Awaitable[Response]]:
    token = session_token(access_key)

    async def auth_middleware(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        ip = client_ip(request)

        # 1) Login link: /?key=...
        if request.url.path == "/" and "key" in request.query_params:
            if limiter.is_blocked(ip):
                return _page("Too many attempts", BLOCKED_MESSAGE, 429)
            given = request.query_params.get("key", "")
            if secrets.compare_digest(given.encode(), access_key.encode()):
                limiter.reset(ip)
                return _login_page(token, cookie_secure)
            if limiter.record_failure(ip):
                return _page("Too many attempts", BLOCKED_MESSAGE, 429)
            return _page(
                "Wrong key",
                "This link's key is not valid. Open the newest link printed by the Colab notebook.",
                401,
            )

        # 2) Every other request needs the session cookie.
        cookie = request.cookies.get(COOKIE_NAME, "")
        if cookie and secrets.compare_digest(cookie.encode(), token.encode()):
            return await call_next(request)

        if _wants_html(request):
            return _page(
                "Open the link from the Colab notebook",
                "KhmerVox needs the link printed in the Colab notebook output (it contains your access key).",
                401,
            )
        return JSONResponse(
            {"error": "Not signed in. Open the link printed by the Colab notebook.", "details": []},
            status_code=401,
        )

    return auth_middleware
