"""FastAPI app: API routes + the built React frontend, on one origin (spec 2.3, 4.1, 4.3)."""

from __future__ import annotations

import logging
import shutil
import sys
import threading
import time
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from .auth import FailureLimiter, make_auth_middleware
from .config import Settings
from .tts_engine import TTSEngine, create_engine

log = logging.getLogger("khmervox")


def setup_logging(log_file: Path | None) -> None:
    """Log to the notebook cell output and to a file (spec 7.4). Never log keys or script text."""
    if getattr(log, "_khmervox_configured", False):
        return
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(message)s", "%H:%M:%S")
    stream = logging.StreamHandler(sys.stdout)
    stream.setFormatter(fmt)
    log.addHandler(stream)
    if log_file is not None:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        file_handler = logging.FileHandler(log_file, encoding="utf-8")
        file_handler.setFormatter(fmt)
        log.addHandler(file_handler)
    log.propagate = False
    log._khmervox_configured = True  # type: ignore[attr-defined]


def error_json(status: int, message: str, details: list[str] | None = None) -> JSONResponse:
    """Every error uses the same body: {"error": "...", "details": [...]}."""
    return JSONResponse({"error": message, "details": details or []}, status_code=status)


def disk_free_gb(path: Path) -> float:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return round(shutil.disk_usage(probe).free / 1e9, 2)


def create_app(settings: Settings, engine: TTSEngine) -> FastAPI:
    app = FastAPI(title="KhmerVox", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.engine = engine

    for d in (settings.output_dir, settings.samples_dir):
        d.mkdir(parents=True, exist_ok=True)

    # No CORS middleware on purpose: frontend and API share one origin (spec 6.3).
    limiter = FailureLimiter(settings.auth_max_failures, settings.auth_window_sec, settings.auth_block_sec)
    app.middleware("http")(make_auth_middleware(settings.access_key, limiter, settings.cookie_secure))

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed"
        return error_json(exc.status_code, detail)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        details = []
        for err in exc.errors():
            where = ".".join(str(p) for p in err.get("loc", []) if p != "body")
            msg = str(err.get("msg", ""))
            details.append(f"{where}: {msg}" if where else msg)
        return error_json(422, "Invalid request", details)

    @app.exception_handler(Exception)
    async def unexpected_error(_: Request, exc: Exception) -> JSONResponse:
        log.exception("Unhandled error: %s", type(exc).__name__)
        return error_json(500, "Internal server error. See the Colab notebook log.")

    @app.get("/health")
    def health() -> dict[str, Any]:
        info = engine.info()
        status = info.pop("status")
        return {"status": status, **info, "disk_free_gb": disk_free_gb(settings.output_dir)}

    _mount_frontend(app, settings.frontend_dist)
    return app


def _mount_frontend(app: FastAPI, dist: Path) -> None:
    index = dist / "index.html"
    if index.is_file():
        # Registered last, so API routes win. html=True serves index.html for "/".
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
        return

    @app.get("/", response_class=HTMLResponse)
    def frontend_missing() -> str:
        return (
            "<h1>KhmerVox</h1><p>The frontend is not built. "
            f"Run <code>npm ci && npm run build</code> in <code>frontend/</code> (expected {index}).</p>"
        )


def start_server(app: FastAPI, port: int) -> uvicorn.Server:
    """Run uvicorn in a daemon thread so the notebook cell does not block (spec 4.3)."""
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", access_log=False)
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, name="khmervox-server", daemon=True)
    thread.start()
    deadline = time.time() + 30
    while not server.started:
        if not thread.is_alive() or time.time() > deadline:
            raise RuntimeError(f"Server did not start on port {port}. Is the port already in use?")
        time.sleep(0.1)
    log.info("Server listening on http://127.0.0.1:%s", port)
    return server


def build(settings: Settings | None = None) -> tuple[FastAPI, TTSEngine, Settings]:
    """Create settings, engine and app. The notebook calls this, then start_server()."""
    settings = settings or Settings.from_env()
    setup_logging(settings.log_file)
    engine = create_engine(settings.engine, settings.model_id)
    app = create_app(settings, engine)
    return app, engine, settings
