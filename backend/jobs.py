"""Batch jobs: a queue processed one script at a time on the GPU (spec 4.3, 5.2, 5.3, 6.4).

* Only one job is active at a time. Scripts run in the order of the JSON.
* A batch is a list of scenes; each scene has a folder name ("scene"), a voice ("speaker":
  the id of a saved sample), an optional description and seed, and scripts.
* Before each script the voice is resolved again (spec 5.3), so a sample uploaded during
  the job is used by the scripts that have not started yet:
    - speaker audio + transcript -> ``clone_transcript``
    - speaker audio only          -> ``clone``
    - no audio, but description   -> ``design`` (description + seed); the clip is then saved
      as the scene's speaker (its "speaker" id, or ``auto_<scene>``) with the text as its
      transcript, so the other scripts clone it: one consistent voice per scene.
* Cancel: pending scripts become errors ("cancelled"); the running one finishes.
* State lives in memory and is mirrored to ``<outputs>/<job_id>/job.json``.
"""

from __future__ import annotations

import json
import logging
import queue
import secrets
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from .samples import SampleStore
from .tts_engine import EngineNotReady, GenerateRequest, GenerationError, TTSEngine, design_text, write_wav

log = logging.getLogger("khmervox")

ScriptStatus = Literal["pending", "running", "done", "error"]
Mode = Literal["clone", "clone_transcript", "design"]
DEFAULT_SEED = 42
CANCELLED = "cancelled"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_job_id() -> str:
    return f"{datetime.now().strftime('%Y%m%d-%H%M')}-{secrets.token_hex(2)}"


@dataclass
class Script:
    output: str
    text: str
    status: ScriptStatus = "pending"
    error: str | None = None
    mode: Mode | None = None
    duration_sec: float | None = None
    attempts: int = 0
    finished_at: str | None = None

    def to_json(self) -> dict[str, Any]:
        return {
            "output": self.output,
            "text": self.text,
            "status": self.status,
            "error": self.error,
            "mode": self.mode,
            "duration_sec": self.duration_sec,
            "attempts": self.attempts,
            "finished_at": self.finished_at,
        }


@dataclass
class Scene:
    scene: str  # folder name in the ZIP
    description: str | None
    speaker: str | None  # id of a saved reference voice (sample)
    seed: int | None
    scripts: list[Script]
    mode: Mode | None = None
    # Set by validation: "speaker", or auto_<scene> / auto_<scene>_2 ... when a scene
    # has several entries without "speaker".
    voice_id: str | None = None

    @property
    def speaker_id(self) -> str:
        """The voice this entry uses (spec 5.3)."""
        return self.voice_id or self.speaker or f"auto_{self.scene}"


def counts(scripts: list[Script]) -> dict[str, int]:
    c = {"pending": 0, "running": 0, "done": 0, "error": 0}
    for s in scripts:
        c[s.status] += 1
    return {**c, "total": len(scripts)}


@dataclass
class Job:
    job_id: str
    scenes: list[Scene]
    created_at: str = field(default_factory=now_iso)
    started: bool = False

    def scripts(self) -> list[Script]:
        return [sc for sp in self.scenes for sc in sp.scripts]

    def find(self, output: str) -> tuple[Scene, Script] | None:
        for sp in self.scenes:
            for sc in sp.scripts:
                if sc.output == output:
                    return sp, sc
        return None

    @property
    def active(self) -> bool:
        return any(sc.status in ("pending", "running") for sc in self.scripts())

    @property
    def status(self) -> str:
        if not self.active:
            return "finished"
        return "running" if self.started else "queued"

    def to_json(self) -> dict[str, Any]:
        all_scripts = self.scripts()
        c = counts(all_scripts)
        finished = c["done"] + c["error"]
        return {
            "job_id": self.job_id,
            "created_at": self.created_at,
            "status": self.status,
            "progress": int(100 * finished / c["total"]) if c["total"] else 100,
            "counts": c,
            "scenes": [
                {
                    "scene": sp.scene,
                    "description": sp.description,
                    "speaker": sp.speaker,
                    "speaker_id": sp.speaker_id,
                    "seed": sp.seed,
                    "mode": sp.mode,
                    "counts": counts(sp.scripts),
                    "scripts": [sc.to_json() for sc in sp.scripts],
                }
                for sp in self.scenes
            ],
        }


class JobError(Exception):
    def __init__(self, status: int, message: str, extra: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.extra = extra or {}


class JobRunner:
    def __init__(self, engine: TTSEngine, samples: SampleStore, output_dir: Path) -> None:
        self.engine = engine
        self.samples = samples
        self.output_dir = output_dir
        self._jobs: dict[str, Job] = {}
        self._latest: str | None = None
        self._lock = threading.RLock()
        self._queue: queue.Queue[tuple[str, str]] = queue.Queue()
        self._worker = threading.Thread(target=self._work, name="khmervox-batch", daemon=True)
        self._worker.start()
        samples.in_use = self.samples_in_use

    # ----- queries -----

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def latest(self) -> Job | None:
        with self._lock:
            return self._jobs.get(self._latest) if self._latest else None

    def active_job(self) -> Job | None:
        with self._lock:
            return next((j for j in self._jobs.values() if j.active), None)

    def snapshot(self, job: Job) -> dict[str, Any]:
        with self._lock:
            return job.to_json()

    def samples_in_use(self) -> set[str]:
        """Voice (sample) ids of scenes that still have pending/running scripts (blocks deletes)."""
        with self._lock:
            return {
                sp.speaker_id
                for job in self._jobs.values()
                for sp in job.scenes
                if any(sc.status in ("pending", "running") for sc in sp.scripts)
            }

    def job_dir(self, job: Job) -> Path:
        return self.output_dir / job.job_id

    def script_path(self, job: Job, sp: Scene, sc: Script) -> Path:
        return self.job_dir(job) / sp.scene / sc.output

    # ----- commands -----

    def create(self, scenes: list[dict[str, Any]]) -> Job:
        """Queue a validated batch (the ``scenes`` of a ValidationResult)."""
        with self._lock:
            running = self.active_job()
            if running is not None:
                raise JobError(
                    409,
                    "A job is already running. Wait for it to finish, or cancel it.",
                    {"job_id": running.job_id},
                )
            job = Job(
                job_id=new_job_id(),
                scenes=[
                    Scene(
                        scene=sp["scene"],
                        description=sp.get("description"),
                        speaker=sp.get("speaker"),
                        voice_id=sp.get("speaker_id"),
                        seed=sp.get("seed"),
                        scripts=[Script(output=s["output"], text=s["text"]) for s in sp["scripts"]],
                    )
                    for sp in scenes
                ],
            )
            while job.job_id in self._jobs:
                job.job_id = new_job_id()
            for sp in job.scenes:
                sp.mode = self._resolve(sp)[0]
            self._jobs[job.job_id] = job
            self._latest = job.job_id
            self._save(job)
            for sc_sp in job.scenes:
                for sc in sc_sp.scripts:
                    self._queue.put((job.job_id, sc.output))
        log.info("job %s queued: %d scripts", job.job_id, len(job.scripts()))
        return job

    def regenerate(self, job_id: str, output: str) -> Script:
        with self._lock:
            job = self._require(job_id)
            found = job.find(output)
            if found is None:
                raise JobError(404, f"No script with output {output!r} in job {job_id}.")
            sp, sc = found
            if sc.status in ("pending", "running"):
                raise JobError(409, f"{output} is already {sc.status}.")
            other = self.active_job()
            if other is not None and other.job_id != job_id:
                raise JobError(409, "Another job is running.", {"job_id": other.job_id})
            sc.status, sc.error = "pending", None
            self._save(job)
            self._queue.put((job_id, output))
            return sc

    def cancel(self, job_id: str) -> Job:
        with self._lock:
            job = self._require(job_id)
            n = 0
            for sc in job.scripts():
                if sc.status == "pending":
                    sc.status, sc.error, sc.finished_at = "error", CANCELLED, now_iso()
                    n += 1
            self._save(job)
        log.info("job %s cancelled: %d scripts", job_id, n)
        return job

    def _require(self, job_id: str) -> Job:
        job = self._jobs.get(job_id)
        if job is None:
            raise JobError(404, "Job not found. It may be from an earlier Colab run.")
        return job

    # ----- worker -----

    def _resolve(self, sp: Scene) -> tuple[Mode | None, Any]:
        """Which voice this scene's next script uses (spec 5.3)."""
        sample = self.samples.get(sp.speaker_id)
        if sample is not None:
            return ("clone_transcript" if sample.transcript else "clone"), sample
        if sp.description:
            return "design", None
        return None, None

    def _work(self) -> None:
        while True:
            job_id, output = self._queue.get()
            try:
                self._run_one(job_id, output)
            except Exception:  # noqa: BLE001 - never let the worker thread die
                log.exception("batch worker error (job %s, %s)", job_id, output)

    def _run_one(self, job_id: str, output: str) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            found = job.find(output) if job else None
            if job is None or found is None:
                return
            sp, sc = found
            if sc.status != "pending":  # cancelled, or queued twice
                return
            mode, sample = self._resolve(sp)
            sp.mode = mode
            sc.status, sc.mode, sc.error = "running", mode, None
            sc.attempts += 1
            job.started = True
            self._save(job)
            path = self.script_path(job, sp, sc)
            text, seed, description = sc.text, sp.seed, sp.description

        started = time.monotonic()
        error: str | None = None
        duration: float | None = None
        try:
            if mode is None:
                raise GenerationError(
                    f"No voice: speaker {sp.speaker_id!r} has no audio and the scene has no description."
                )
            if mode == "design":
                req = GenerateRequest(
                    text=design_text(description or "", text),
                    seed=seed if seed is not None else DEFAULT_SEED,
                )
            else:
                ref = str(self.samples.wav_path(sample.id))
                req = GenerateRequest(
                    text=text,
                    reference_wav_path=ref,
                    prompt_wav_path=ref if mode == "clone_transcript" else None,
                    prompt_text=sample.transcript if mode == "clone_transcript" else None,
                )
            audio = self.engine.generate(req, priority="batch")
            assert self.engine.sample_rate is not None
            duration = write_wav(path, audio, self.engine.sample_rate)
            if mode == "design" and self.samples.get(sp.speaker_id) is None:
                # Design once, then clone (spec 5.3): this clip becomes the scene's voice.
                self.samples.save(sp.speaker_id, path, text, source="auto")
                log.info("job %s: %s saved as speaker %s", job_id, output, sp.speaker_id)
        except (EngineNotReady, GenerationError) as exc:
            error = str(exc)
        except Exception as exc:  # noqa: BLE001 - recorded on the script; trace in the log
            log.exception("job %s: %s failed", job_id, output)
            error = f"{type(exc).__name__}: {exc}"

        with self._lock:
            sc.finished_at = now_iso()
            if error is None:
                sc.status, sc.duration_sec = "done", duration
            else:
                sc.status, sc.error, sc.duration_sec = "error", error, None
            self._save(job)
        log.info(
            "job %s %s/%s %s %.1fs%s",
            job_id,
            sp.scene,
            output,
            sc.status,
            time.monotonic() - started,
            f" ({mode})" if mode else "",
        )
        if not job.active:
            c = counts(job.scripts())
            log.info("job %s finished: %d done, %d error", job_id, c["done"], c["error"])

    def _save(self, job: Job) -> None:
        """Mirror the job to job.json (spec 4.4). Text stays UTF-8."""
        try:
            d = self.job_dir(job)
            d.mkdir(parents=True, exist_ok=True)
            tmp = d / "job.json.part"
            tmp.write_text(json.dumps(job.to_json(), ensure_ascii=False, indent=1), "utf-8")
            tmp.replace(d / "job.json")
        except OSError:
            log.exception("could not write job.json for %s", job.job_id)
