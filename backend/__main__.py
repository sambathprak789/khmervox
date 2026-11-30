"""Run the server on this computer without a GPU (fake engine), for testing the UI.

    KHMERVOX_ENGINE=fake KHMERVOX_COOKIE_SECURE=0 python -m backend
    KHMERVOX_FAKE_DELAY=1.5 python -m backend   # slow fake clips, to watch batch progress

Then open the printed link. On Colab, the notebook starts the server instead.
"""

from __future__ import annotations

import os
import time
from pathlib import Path

from .config import Settings
from .main import build, start_server


def main() -> None:
    os.environ.setdefault("KHMERVOX_ENGINE", "fake")
    os.environ.setdefault("KHMERVOX_COOKIE_SECURE", "0")  # plain http on localhost
    tmp = Path(".khmervox-local")
    os.environ.setdefault("KHMERVOX_OUTPUT_DIR", str(tmp / "outputs"))
    os.environ.setdefault("KHMERVOX_SAMPLES_DIR", str(tmp / "samples"))
    os.environ.setdefault("KHMERVOX_LOG_FILE", str(tmp / "khmervox.log"))
    os.environ.setdefault("KHMERVOX_FRONTEND_DIST", "frontend/dist")

    settings = Settings.from_env()
    app, engine, settings = build(settings)
    # Optional: make the fake engine slow, to watch progress in the UI (seconds per clip).
    delay = float(os.environ.get("KHMERVOX_FAKE_DELAY", "0") or 0)
    if delay and hasattr(engine, "delay_sec"):
        engine.delay_sec = delay
    engine.load_in_background()
    start_server(app, settings.port)
    print(f"\nOpen: http://127.0.0.1:{settings.port}/?key={settings.access_key}\n", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
