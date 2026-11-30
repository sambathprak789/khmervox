"""Text-to-speech engines.

``VoxCPMEngine`` wraps the official ``voxcpm`` package (VoxCPM2) and runs on the Colab GPU.
``FakeEngine`` needs no model, so the server and tests run without a GPU (spec 8.3).
Speech generation is added in Milestone 2; this milestone loads the model and reports health.

The model is loaded once, in a background thread, so the server can answer ``/health``
(status "loading") while the weights download.
"""

from __future__ import annotations

import logging
import threading
import traceback
from abc import ABC, abstractmethod
from typing import Any, Literal

log = logging.getLogger("khmervox")

EngineStatus = Literal["loading", "ok", "error"]


class TTSEngine(ABC):
    name: str

    def __init__(self, model_id: str) -> None:
        self.model_id = model_id
        self.status: EngineStatus = "loading"
        self.error: str | None = None
        self.sample_rate: int | None = None

    @abstractmethod
    def _load(self) -> None:
        """Load the model. Must set ``self.sample_rate``."""

    def gpu_info(self) -> dict[str, Any]:
        return {"gpu": None, "gpu_memory_used_mb": None, "gpu_memory_total_mb": None}

    def load(self) -> None:
        self.status = "loading"
        self.error = None
        try:
            self._load()
        except Exception as exc:  # noqa: BLE001 - reported through /health
            self.status = "error"
            self.error = f"{type(exc).__name__}: {exc}"
            log.error("Model load failed:\n%s", traceback.format_exc())
            return
        self.status = "ok"
        log.info("Model ready: %s (%s Hz)", self.model_id, self.sample_rate)

    def load_in_background(self) -> threading.Thread:
        thread = threading.Thread(target=self.load, name="khmervox-model-load", daemon=True)
        thread.start()
        return thread

    def info(self) -> dict[str, Any]:
        return {
            "engine": self.name,
            "model": self.model_id,
            "model_loaded": self.status == "ok",
            "status": self.status,
            "error": self.error,
            "sample_rate": self.sample_rate,
            **self.gpu_info(),
        }


class FakeEngine(TTSEngine):
    """No model, no GPU. Used by the tests and for running the server on a laptop."""

    name = "fake"

    def __init__(self, model_id: str = "fake", sample_rate: int = 48000) -> None:
        super().__init__(model_id)
        self._fake_rate = sample_rate

    def _load(self) -> None:
        self.sample_rate = self._fake_rate


class VoxCPMEngine(TTSEngine):
    """VoxCPM2 via the official package: ``VoxCPM.from_pretrained(...)``."""

    name = "voxcpm"

    def __init__(self, model_id: str) -> None:
        super().__init__(model_id)
        self.model: Any = None

    def _load(self) -> None:
        from voxcpm import VoxCPM  # imported here: only installed on Colab

        # load_denoiser=False: reference audio is converted with ffmpeg instead (spec 4.5),
        # and the denoiser model is a large extra download.
        self.model = VoxCPM.from_pretrained(self.model_id, load_denoiser=False)
        self.sample_rate = int(self.model.tts_model.sample_rate)

    def gpu_info(self) -> dict[str, Any]:
        try:
            import torch

            if not torch.cuda.is_available():
                return super().gpu_info()
            free, total = torch.cuda.mem_get_info()
            return {
                "gpu": torch.cuda.get_device_name(0),
                "gpu_memory_used_mb": round((total - free) / 2**20, 1),
                "gpu_memory_total_mb": round(total / 2**20, 1),
            }
        except Exception:  # noqa: BLE001 - health info is best effort
            return super().gpu_info()


def create_engine(kind: str, model_id: str) -> TTSEngine:
    if kind == "fake":
        return FakeEngine()
    if kind == "voxcpm":
        return VoxCPMEngine(model_id)
    raise ValueError(f"Unknown engine {kind!r} (use 'voxcpm' or 'fake')")
