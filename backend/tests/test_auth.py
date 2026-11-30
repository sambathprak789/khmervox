from __future__ import annotations

from fastapi.testclient import TestClient

from backend.auth import COOKIE_NAME, FailureLimiter, session_token

from .conftest import TEST_KEY


def test_login_link_sets_strict_httponly_cookie(anon: TestClient) -> None:
    r = anon.get(f"/?key={TEST_KEY}")
    assert r.status_code == 200
    cookie = r.headers["set-cookie"]
    assert f"{COOKIE_NAME}={session_token(TEST_KEY)}" in cookie
    assert "HttpOnly" in cookie
    assert "Secure" in cookie
    assert "SameSite=strict" in cookie or "SameSite=Strict" in cookie
    # The key never ends up in the cookie, and the page navigates to "/" without the key.
    assert TEST_KEY not in cookie
    assert "location.replace('/' + location.hash)" in r.text


def test_signed_in_client_gets_app_and_api(client: TestClient) -> None:
    assert client.get("/").status_code == 200
    assert client.get("/favicon.svg").status_code == 200
    assert client.get("/health").status_code == 200


def test_no_cookie_api_gets_json_401(anon: TestClient) -> None:
    r = anon.get("/health")
    assert r.status_code == 401
    assert r.json()["error"].startswith("Not signed in")
    assert r.json()["details"] == []


def test_no_cookie_browser_gets_html_401(anon: TestClient) -> None:
    r = anon.get("/", headers={"Accept": "text/html"})
    assert r.status_code == 401
    assert "Open the link from the Colab notebook" in r.text


def test_static_files_need_cookie(anon: TestClient) -> None:
    assert anon.get("/favicon.svg").status_code == 401


def test_forged_cookie_rejected(anon: TestClient) -> None:
    anon.cookies.set(COOKIE_NAME, "0" * 64)
    assert anon.get("/health").status_code == 401


def test_wrong_key_is_401(anon: TestClient) -> None:
    r = anon.get("/?key=nope", headers={"Accept": "text/html"})
    assert r.status_code == 401
    assert "set-cookie" not in r.headers


def test_ten_wrong_keys_block_the_ip(anon: TestClient) -> None:
    ip = {"CF-Connecting-IP": "203.0.113.7"}
    codes = [anon.get("/?key=wrong", headers=ip).status_code for _ in range(10)]
    assert codes[:9] == [401] * 9
    assert codes[9] == 429
    # Even the right key is refused while blocked.
    assert anon.get(f"/?key={TEST_KEY}", headers=ip).status_code == 429
    # Another IP is not affected.
    assert anon.get(f"/?key={TEST_KEY}", headers={"CF-Connecting-IP": "198.51.100.1"}).status_code == 200


def test_limiter_window_and_unblock() -> None:
    now = [1000.0]
    lim = FailureLimiter(max_failures=3, window_sec=600, block_sec=600, clock=lambda: now[0])
    assert not lim.record_failure("a")
    assert not lim.record_failure("a")
    now[0] += 601  # first two failures fall out of the window
    assert not lim.record_failure("a")
    assert not lim.is_blocked("a")
    assert not lim.record_failure("a")
    assert lim.record_failure("a")
    assert lim.is_blocked("a")
    now[0] += 600
    assert not lim.is_blocked("a")


def test_success_resets_failures() -> None:
    lim = FailureLimiter(max_failures=3, window_sec=600, block_sec=600)
    lim.record_failure("a")
    lim.record_failure("a")
    lim.reset("a")
    assert not lim.record_failure("a")
