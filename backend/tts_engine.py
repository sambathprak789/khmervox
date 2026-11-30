"""Text-to-speech engines and the GPU lock.

``VoxCPMEngine`` wraps the official ``voxcpm`` package (VoxCPM2) and runs on the Colab GPU.
``FakeEngine`` makes short tones instead, so the server and tests run without a GPU (spec 8.3).

The model is loaded once, in a background thread, so the server can answer ``/health``
(status "loading") while the weights download.

Only one generation runs on the GPU at a time (spec 4.3). Interactive requests (``/tts``,
``/tts/clone``) wait for the current generation only, then go before the next batch script.
"""

from __future__ import annotations

import logging
import math
import os
import threading
import time
import traceback
from abc import ABC, abstractmethod
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import numpy as np
import soundfile as sf

log = logging.getLogger("khmervox")

EngineStatus = Literal["loading", "ok", "error"]
MAX_SEED = 2**31 - 1
Priority = Literal["interactive", "batch"]


class EngineNotReady(Exception):
    """The model is still loading, or failed to load."""


class GenerationError(Exception):
    """Generation failed; the message is safe to show to the user."""


class GpuScheduler:
    """A lock where interactive callers go before waiting batch callers."""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._busy = False
        self._interactive_waiting = 0

    @contextmanager
    def acquire(self, priority: Priority) -> Iterator[None]:
        with self._cond:
            if priority == "interactive":
                self._interactive_waiting += 1
                try:
                    while self._busy:
                        self._cond.wait()
                finally:
                    self._interactive_waiting -= 1
            else:
                while self._busy or self._interactive_waiting > 0:
                    self._cond.wait()
            self._busy = True
        try:
            yield
        finally:
            with self._cond:
                self._busy = False
                self._cond.notify_all()

    @property
    def busy(self) -> bool:
        return self._busy


@dataclass(frozen=True)
class GenerateRequest:
    """One generation. ``text`` may start with "(voice description)" for voice design."""

    text: str
    reference_wav_path: str | None = None
    prompt_wav_path: str | None = None
    prompt_text: str | None = None
    seed: int | None = None  # same seed + same input -> (nearly) the same voice

    def __post_init__(self) -> None:
        if not self.text.strip():
            raise ValueError("text must not be empty")
        if self.seed is not None and not 0 <= self.seed <= MAX_SEED:
            raise ValueError(f"seed must be between 0 and {MAX_SEED}")
        if (self.prompt_wav_path is None) != (self.prompt_text is None):
            raise ValueError("prompt_wav_path and prompt_text must be given together")


def design_text(description: str, text: str) -> str:
    """VoxCPM2 voice design: the description goes in parentheses before the text."""
    description = description.strip().replace("(", "").replace(")", "")
    return f"({description}){text}" if description else text


def write_wav(path: Path, audio: np.ndarray, sample_rate: int) -> float:
    """Write mono 16-bit PCM WAV (spec 4.5). Returns the duration in seconds."""
    path.parent.mkdir(parents=True, exist_ok=True)
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    audio = np.clip(np.nan_to_num(audio), -1.0, 1.0)
    tmp = path.with_name(path.name + ".part")
    sf.write(str(tmp), audio, sample_rate, subtype="PCM_16", format="WAV")
    os.replace(tmp, path)  # never leave a half-written file under the real name
    return round(len(audio) / sample_rate, 3)


class TTSEngine(ABC):
    name: str

    def __init__(self, model_id: str, cfg_value: float = 2.0, inference_timesteps: int = 10) -> None:
        self.model_id = model_id
        self.cfg_value = cfg_value
        self.inference_timesteps = inference_timesteps
        self.status: EngineStatus = "loading"
        self.error: str | None = None
        self.sample_rate: int | None = None
        self.gpu = GpuScheduler()

    # ----- loading -----

    @abstractmethod
    def _load(self) -> None:
        """Load the model. Must set ``self.sample_rate``."""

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

    # ----- generation -----

    @abstractmethod
    def _generate(self, req: GenerateRequest) -> np.ndarray:
        """Return a mono float waveform at ``self.sample_rate``."""

    def _is_out_of_memory(self, exc: BaseException) -> bool:
        return "out of memory" in str(exc).lower()

    def _free_gpu_memory(self) -> None:  # noqa: B027 - optional hook, nothing to free by default
        return None

    def generate(self, req: GenerateRequest, priority: Priority = "interactive") -> np.ndarray:
        """Generate one clip, holding the GPU lock. Raises EngineNotReady or GenerationError."""
        if self.status != "ok":
            raise EngineNotReady(
                "The model is still loading. Try again in a moment."
                if self.status == "loading"
                else f"The model failed to load: {self.error}"
            )
        with self.gpu.acquire(priority):
            started = time.monotonic()
            try:
                audio = self._generate(req)
            except Exception as exc:  # noqa: BLE001 - turned into a user-facing error
                if self._is_out_of_memory(exc):
                    self._free_gpu_memory()
                    log.error("GPU out of memory during generation")
                    raise GenerationError(
                        "GPU out of memory. Try a shorter text, or restart the Colab runtime."
                    ) from exc
                log.error("Generation failed:\n%s", traceback.format_exc())
                raise GenerationError(f"Generation failed: {type(exc).__name__}: {exc}") from exc
            audio = np.asarray(audio, dtype=np.float32).reshape(-1)
            if audio.size == 0:
                raise GenerationError("The model returned empty audio. Try again or change the text.")
            log.info(
                "generated %.2fs audio in %.2fs (%s)",
                audio.size / (self.sample_rate or 1),
                time.monotonic() - started,
                priority,
            )
            return audio

    # ----- health -----

    def gpu_info(self) -> dict[str, Any]:
        return {"gpu": None, "gpu_memory_used_mb": None, "gpu_memory_total_mb": None}

    @property
    def device(self) -> str | None:
        """ "cuda" or "cpu" once loaded. The UI warns when the real model runs on the CPU."""
        return "cpu" if self.status == "ok" else None

    def info(self) -> dict[str, Any]:
        return {
            "engine": self.name,
            "model": self.model_id,
            "model_loaded": self.status == "ok",
            "status": self.status,
            "error": self.error,
            "sample_rate": self.sample_rate,
            "device": self.device,
            "gpu_busy": self.gpu.busy,
            **self.gpu_info(),
        }


class FakeEngine(TTSEngine):
    """No model, no GPU: returns a quiet tone whose length follows the text. For tests and laptops."""

    name = "fake"

    def __init__(self, model_id: str = "fake", sample_rate: int = 48000, delay_sec: float = 0.0) -> None:
        super().__init__(model_id)
        self._fake_rate = sample_rate
        self.delay_sec = delay_sec
        self.calls: list[GenerateRequest] = []

    def _load(self) -> None:
        self.sample_rate = self._fake_rate

    def _generate(self, req: GenerateRequest) -> np.ndarray:
        self.calls.append(req)
        if self.delay_sec:
            time.sleep(self.delay_sec)
        sr = self.sample_rate or self._fake_rate
        seconds = min(10.0, max(0.5, 0.06 * len(req.text)))
        t = np.arange(int(sr * seconds), dtype=np.float32) / sr
        freq = 220.0 if req.reference_wav_path is None else 330.0
        return (0.1 * np.sin(2 * math.pi * freq * t)).astype(np.float32)


class VoxCPMEngine(TTSEngine):
    """VoxCPM2 via the official package (checked against voxcpm 2.0.3)."""

    name = "voxcpm"

    def __init__(self, model_id: str, cfg_value: float = 2.0, inference_timesteps: int = 10) -> None:
        super().__init__(model_id, cfg_value, inference_timesteps)
        self.model: Any = None

    def _load(self) -> None:
        from voxcpm import VoxCPM  # imported here: only installed on Colab

        # load_denoiser=False: reference audio is converted with ffmpeg instead (spec 4.5),
        # and the denoiser model is a large extra download.
        self.model = VoxCPM.from_pretrained(self.model_id, load_denoiser=False)
        self.sample_rate = int(self.model.tts_model.sample_rate)

    def adopt_model_from(self, other: Any) -> bool:
        """Reuse the model of an engine from an earlier run of the notebook cell (no reload).

        ``other`` may be an instance of an older version of this class, after a git pull.
        """
        model = getattr(other, "model", None)
        if model is None or getattr(other, "status", None) != "ok" or other.model_id != self.model_id:
            return False
        self.model = model
        self.sample_rate = int(model.tts_model.sample_rate)
        self.status = "ok"
        self.error = None
        return True

    @property
    def device(self) -> str | None:
        if self.status != "ok" or self.model is None:
            return None
        dev = str(getattr(self.model.tts_model, "device", "cpu"))
        return "cuda" if dev.startswith("cuda") else dev

    def _seed(self, seed: int) -> None:
        import random

        import torch

        random.seed(seed)
        np.random.seed(seed)
        torch.manual_seed(seed)  # also seeds CUDA

    def _generate(self, req: GenerateRequest) -> np.ndarray:
        if req.seed is not None:
            self._seed(req.seed)
        return self.model.generate(
            text=req.text,
            reference_wav_path=req.reference_wav_path,
            prompt_wav_path=req.prompt_wav_path,
            prompt_text=req.prompt_text,
            cfg_value=self.cfg_value,
            inference_timesteps=self.inference_timesteps,
        )

    def _is_out_of_memory(self, exc: BaseException) -> bool:
        try:
            import torch

            if isinstance(exc, torch.cuda.OutOfMemoryError):
                return True
        except Exception:  # noqa: BLE001
            pass
        return super()._is_out_of_memory(exc)

    def _free_gpu_memory(self) -> None:
        try:
            import gc

            import torch

            gc.collect()
            torch.cuda.empty_cache()
        except Exception:  # noqa: BLE001 - best effort
            pass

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


def create_engine(
    kind: str, model_id: str, cfg_value: float = 2.0, inference_timesteps: int = 10
) -> TTSEngine:
    if kind == "fake":
        return FakeEngine()
    if kind == "voxcpm":
        return VoxCPMEngine(model_id, cfg_value, inference_timesteps)
    raise ValueError(f"Unknown engine {kind!r} (use 'voxcpm' or 'fake')")
