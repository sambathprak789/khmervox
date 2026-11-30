from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.tts_engine import FakeEngine

TEST_KEY = "test-key-123"


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<!doctype html><title>KhmerVox</title><div id=root></div>", "utf-8")
    (dist / "favicon.svg").write_text("<svg/>", "utf-8")
    return Settings(
        access_key=TEST_KEY,
        engine="fake",
        output_dir=tmp_path / "outputs",
        samples_dir=tmp_path / "samples",
        frontend_dist=dist,
        log_file=None,
        cookie_secure=True,
    )


@pytest.fixture
def engine() -> FakeEngine:
    e = FakeEngine()
    e.load()
    return e


@pytest.fixture
def anon(settings: Settings, engine: FakeEngine) -> Iterator[TestClient]:
    """A client without the session cookie. https so the Secure cookie is kept."""
    with TestClient(create_app(settings, engine), base_url="https://testserver") as c:
        yield c


@pytest.fixture
def client(anon: TestClient) -> TestClient:
    """A signed-in client."""
    r = anon.get(f"/?key={TEST_KEY}")
    assert r.status_code == 200
    return anon
