from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.tts_engine import FakeEngine, TTSEngine

from .conftest import TEST_KEY


def signed_in(app) -> TestClient:  # type: ignore[no-untyped-def]
    c = TestClient(app, base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    return c


def test_health_ready(client: TestClient) -> None:
    body = client.get("/health").json()
    assert body["status"] == "ok"
    assert body["model_loaded"] is True
    assert body["engine"] == "fake"
    assert body["sample_rate"] == 48000
    assert body["gpu"] is None
    assert body["disk_free_gb"] > 0
    assert body["error"] is None


def test_health_while_loading(settings: Settings) -> None:
    engine = FakeEngine()  # not loaded yet
    body = signed_in(create_app(settings, engine)).get("/health").json()
    assert body["status"] == "loading"
    assert body["model_loaded"] is False


class BrokenEngine(TTSEngine):
    name = "voxcpm"

    def _load(self) -> None:
        raise RuntimeError("CUDA not available")

    def _generate(self, req):  # type: ignore[no-untyped-def]
        raise AssertionError("not loaded")


def test_health_reports_load_error(settings: Settings) -> None:
    engine = BrokenEngine("openbmb/VoxCPM2")
    engine.load()
    body = signed_in(create_app(settings, engine)).get("/health").json()
    assert body["status"] == "error"
    assert body["error"] == "RuntimeError: CUDA not available"


def test_background_load(settings: Settings) -> None:
    engine = FakeEngine()
    engine.load_in_background().join(timeout=5)
    assert engine.status == "ok"


def test_unknown_route_is_json_404(client: TestClient) -> None:
    r = client.post("/nope")
    assert r.status_code in (404, 405)
    assert "error" in r.json()


def test_missing_frontend_build(settings: Settings, tmp_path: Path) -> None:
    s = Settings(**{**settings.__dict__, "frontend_dist": tmp_path / "missing"})
    engine = FakeEngine()
    engine.load()
    r = signed_in(create_app(s, engine)).get("/")
    assert r.status_code == 200
    assert "not built" in r.text
