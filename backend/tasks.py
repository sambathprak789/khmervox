"""Short generation tasks for the Text → Speech and Clone voice tabs (spec 4.3, polling).

A request returns a ``task_id`` at once; the browser polls the task until it is done,
then downloads the WAV. Each request stays well under the tunnel's 100-second limit.
Tasks live in memory and are lost when Colab stops, like everything else.
"""

from __future__ import annotations

import logging
import secrets
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from .tts_engine import EngineNotReady, GenerateRequest, GenerationError, TTSEngine, write_wav

log = logging.getLogger("khmervox")

TaskStatus = Literal["pending", "running", "done", "error"]


@dataclass
class Task:
    task_id: str
    kind: str  # "tts" | "clone"
    path: Path
    text: str = ""  # the text that was read (without any voice description), for "Save as sample"
    status: TaskStatus = "pending"
    error: str | None = None
    duration_sec: float | None = None
    created: float = field(default_factory=time.monotonic)
    started: float | None = None
    finished: float | None = None

    def to_json(self) -> dict[str, Any]:
        end = self.finished if self.finished is not None else time.monotonic()
        return {
            "task_id": self.task_id,
            "kind": self.kind,
            "status": self.status,
            "error": self.error,
            "elapsed_sec": round(end - self.created, 1),
            "duration_sec": self.duration_sec,
            "filename": self.path.name,
        }


class TaskStore:
    """Runs each task in its own thread; the engine's GPU lock keeps them one at a time."""

    def __init__(self, engine: TTSEngine, keep: int = 200) -> None:
        self.engine = engine
        self.keep = keep
        self._tasks: dict[str, Task] = {}
        self._lock = threading.Lock()

    def get(self, task_id: str) -> Task | None:
        with self._lock:
            return self._tasks.get(task_id)

    def submit(
        self,
        kind: str,
        req: GenerateRequest,
        path: Path,
        text: str = "",
        cleanup: Callable[[], None] | None = None,
    ) -> Task:
        task = Task(task_id=secrets.token_hex(8), kind=kind, path=path, text=text)
        with self._lock:
            self._tasks[task.task_id] = task
            self._prune()
        threading.Thread(
            target=self._run, args=(task, req, cleanup), name=f"khmervox-{kind}", daemon=True
        ).start()
        return task

    def _run(self, task: Task, req: GenerateRequest, cleanup: Callable[[], None] | None) -> None:
        try:
            task.status = "running"
            task.started = time.monotonic()
            audio = self.engine.generate(req, priority="interactive")
            assert self.engine.sample_rate is not None
            task.duration_sec = write_wav(task.path, audio, self.engine.sample_rate)
            task.status = "done"
            log.info("%s saved %s (%.2fs)", task.kind, task.path.name, task.duration_sec)
        except (EngineNotReady, GenerationError) as exc:
            task.error, task.status = str(exc), "error"
        except Exception as exc:  # noqa: BLE001 - shown to the user, full trace in the log
            log.exception("%s task failed", task.kind)
            task.error, task.status = f"{type(exc).__name__}: {exc}", "error"
        finally:
            task.finished = time.monotonic()
            if cleanup is not None:
                cleanup()

    def _prune(self) -> None:
        """Forget the oldest finished tasks (their WAV files stay on disk)."""
        if len(self._tasks) <= self.keep:
            return
        finished = [t for t in self._tasks.values() if t.status in ("done", "error")]
        finished.sort(key=lambda t: t.created)
        for t in finished[: len(self._tasks) - self.keep]:
            del self._tasks[t.task_id]
