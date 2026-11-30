"""Settings, read from environment variables set by the notebook's config cell (spec 7.3)."""

from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path

ENV_PREFIX = "KHMERVOX_"


def _env(name: str, default: str) -> str:
    return os.environ.get(ENV_PREFIX + name, default)


def _env_int(name: str, default: int) -> int:
    return int(_env(name, str(default)))


def _env_float(name: str, default: float) -> float:
    return float(_env(name, str(default)))


def _env_bool(name: str, default: bool) -> bool:
    return _env(name, "1" if default else "0").strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    access_key: str
    model_id: str = "openbmb/VoxCPM2"
    engine: str = "voxcpm"  # "voxcpm" on Colab, "fake" for tests and local runs without a GPU
    cfg_value: float = 2.0
    inference_timesteps: int = 10
    port: int = 8000
    output_dir: Path = Path("/content/outputs")
    samples_dir: Path = Path("/content/samples")
    frontend_dist: Path = Path("frontend/dist")
    log_file: Path | None = Path("/content/khmervox.log")
    max_scripts: int = 5000
    max_text_chars: int = 1000
    max_upload_mb: int = 20
    max_json_mb: int = 5
    min_free_disk_gb: float = 1.0
    cookie_secure: bool = True
    # Wrong-key protection (spec 6.4): 10 failures in 10 minutes blocks the IP for 10 minutes.
    auth_max_failures: int = 10
    auth_window_sec: int = 600
    auth_block_sec: int = 600

    @classmethod
    def from_env(cls) -> Settings:
        key = _env("KEY", "").strip() or secrets.token_urlsafe(24)
        log_file = _env("LOG_FILE", "/content/khmervox.log").strip()
        return cls(
            access_key=key,
            model_id=_env("MODEL_ID", cls.model_id),
            engine=_env("ENGINE", cls.engine),
            cfg_value=_env_float("CFG_VALUE", cls.cfg_value),
            inference_timesteps=_env_int("INFERENCE_TIMESTEPS", cls.inference_timesteps),
            port=_env_int("PORT", cls.port),
            output_dir=Path(_env("OUTPUT_DIR", str(cls.output_dir))),
            samples_dir=Path(_env("SAMPLES_DIR", str(cls.samples_dir))),
            frontend_dist=Path(_env("FRONTEND_DIST", str(cls.frontend_dist))),
            log_file=Path(log_file) if log_file else None,
            max_scripts=_env_int("MAX_SCRIPTS", cls.max_scripts),
            max_text_chars=_env_int("MAX_TEXT_CHARS", cls.max_text_chars),
            max_upload_mb=_env_int("MAX_UPLOAD_MB", cls.max_upload_mb),
            max_json_mb=_env_int("MAX_JSON_MB", cls.max_json_mb),
            min_free_disk_gb=_env_float("MIN_FREE_DISK_GB", cls.min_free_disk_gb),
            cookie_secure=_env_bool("COOKIE_SECURE", cls.cookie_secure),
        )
