"""FastAPI app: API routes + the built React frontend, on one origin (spec 2.3, 4.1, 4.3)."""

from __future__ import annotations

import logging
import secrets
import shutil
import sys
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote

import uvicorn
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from .auth import FailureLimiter, make_auth_middleware
from .config import Settings
from .jobs import JobError, JobRunner
from .names import nfc
from .samples import (
    SampleError,
    SampleStore,
    check_sample_id,
    clean_transcript,
    convert_to_reference_wav,
    export_files,
    import_zip,
    save_upload_to_temp,
)
from .tasks import Task, TaskStore
from .tts_engine import MAX_SEED, GenerateRequest, TTSEngine, create_engine, design_text
from .validation import validate_batch
from .zipper import manifest_entries, stream_files, stream_zip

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


def error_json(status: int, message: str, details: list[str] | None = None, **extra: Any) -> JSONResponse:
    """Every error uses the same body: {"error": "...", "details": [...]} (+ e.g. job_id)."""
    return JSONResponse({"error": message, "details": details or [], **extra}, status_code=status)


def disk_free_gb(path: Path) -> float:
    probe = path
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return round(shutil.disk_usage(probe).free / 1e9, 2)


class ApiError(Exception):
    """Raise from a route to return {"error", "details"} with a status code."""

    def __init__(self, status: int, message: str, details: list[str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.details = details or []


MAX_DESCRIPTION_CHARS = 300  # spec 5.4
MAX_SAMPLES_ZIP_MB = 200  # samples ZIP import


class TtsBody(BaseModel):
    text: str
    description: str | None = None
    seed: int | None = None


class SampleCopyBody(BaseModel):
    from_id: str
    to_id: str


class SampleFromTaskBody(BaseModel):
    task_id: str
    id: str
    transcript: str | None = None


def upload_suffix(upload: UploadFile) -> str:
    suffix = Path(upload.filename or "").suffix.lower()
    return suffix if suffix and len(suffix) <= 6 and suffix[1:].isalnum() else ".bin"


def read_upload(upload: UploadFile, max_mb: int) -> Path:
    """Stream an upload to a temp file, refusing files over the limit (spec 6.4)."""
    chunks = iter(lambda: upload.file.read(1 << 20), b"")
    return save_upload_to_temp(chunks, max_mb * 1024 * 1024, upload_suffix(upload))


def check_seed(seed: int | None) -> int | None:
    if seed is not None and not 0 <= seed <= MAX_SEED:
        raise ApiError(422, f"seed must be a whole number from 0 to {MAX_SEED}")
    return seed


def check_description(description: str | None) -> str:
    description = (description or "").strip()
    if len(description) > MAX_DESCRIPTION_CHARS:
        raise ApiError(
            422, f"description is too long ({len(description)} characters, max {MAX_DESCRIPTION_CHARS})"
        )
    return description


def check_text(text: str, max_chars: int, field: str = "text") -> str:
    """Spec 5.4 / 6.4: not empty after trim, at most max_chars characters."""
    if not text.strip():
        raise ApiError(422, f"{field} is empty")
    if len(text) > max_chars:
        raise ApiError(422, f"{field} is too long ({len(text)} characters, max {max_chars})")
    return text.strip()


def single_output_path(output_dir: Path, prefix: str) -> Path:
    """/content/outputs/_single/<prefix>_<YYYYMMDD-HHMMSS>.wav, never overwriting (spec 4.5)."""
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    folder = output_dir / "_single"
    path = folder / f"{prefix}_{stamp}.wav"
    while path.exists():
        path = folder / f"{prefix}_{stamp}-{secrets.token_hex(2)}.wav"
    return path


def content_disposition(filename: str) -> str:
    """attachment with an ASCII fallback name and the real (e.g. Khmer) name in RFC 5987 form.

    Browsers use filename*; the plain filename is for old clients.
    """
    ascii_name = filename.encode("ascii", "replace").decode().replace("?", "_").replace('"', "_")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"


def wav_response(path: Path, duration: float | None) -> FileResponse:
    headers = {"Cache-Control": "no-store", "Content-Disposition": content_disposition(path.name)}
    if duration is not None:
        headers["X-Duration-Sec"] = str(duration)
    return FileResponse(path, media_type="audio/wav", headers=headers)


def require_ready(engine: TTSEngine) -> None:
    if engine.status == "loading":
        raise ApiError(503, "The model is still loading. Try again in a moment.")
    if engine.status == "error":
        raise ApiError(503, f"The model failed to load: {engine.error}")


def create_app(settings: Settings, engine: TTSEngine) -> FastAPI:
    app = FastAPI(title="KhmerVox", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.engine = engine

    for d in (settings.output_dir, settings.samples_dir):
        d.mkdir(parents=True, exist_ok=True)

    # No CORS middleware on purpose: frontend and API share one origin (spec 6.3).
    limiter = FailureLimiter(settings.auth_max_failures, settings.auth_window_sec, settings.auth_block_sec)
    app.middleware("http")(make_auth_middleware(settings.access_key, limiter, settings.cookie_secure))

    @app.exception_handler(ApiError)
    async def api_error(_: Request, exc: ApiError) -> JSONResponse:
        return error_json(exc.status, exc.message, exc.details)

    @app.exception_handler(JobError)
    async def job_error(_: Request, exc: JobError) -> JSONResponse:
        return error_json(exc.status, exc.message, **exc.extra)

    @app.exception_handler(SampleError)
    async def sample_error(_: Request, exc: SampleError) -> JSONResponse:
        return error_json(exc.status, str(exc))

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
        return {
            "status": status,
            **info,
            "disk_free_gb": disk_free_gb(settings.output_dir),
            "limits": {
                "max_text_chars": settings.max_text_chars,
                "max_upload_mb": settings.max_upload_mb,
                "max_json_mb": settings.max_json_mb,
                "max_scripts": settings.max_scripts,
            },
        }

    tasks = TaskStore(engine)
    samples = SampleStore(settings.samples_dir)
    app.state.tasks = tasks
    app.state.samples = samples

    jobs = JobRunner(engine, samples, settings.output_dir)
    app.state.jobs = jobs

    # ----- batch (spec 2.3 D) -----

    @app.post("/batch", status_code=202)
    async def create_batch(request: Request) -> dict[str, Any]:
        """Body: the batch JSON as typed (JSONC allowed). It is validated again here."""
        limit = settings.max_json_mb * 1024 * 1024
        if int(request.headers.get("content-length") or 0) > limit:
            raise ApiError(413, f"The batch JSON is larger than {settings.max_json_mb} MB.")
        raw = await request.body()
        if len(raw) > limit:
            raise ApiError(413, f"The batch JSON is larger than {settings.max_json_mb} MB.")
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ApiError(422, "The batch JSON must be UTF-8 text.") from exc
        with_audio = {s.id for s in samples.list()}
        result = validate_batch(text, with_audio, settings.max_scripts, settings.max_text_chars)
        if not result.ok:
            n = len(result.errors)
            raise ApiError(422, f"The batch has {n} problem{'s' if n != 1 else ''}.", result.errors)
        free = disk_free_gb(settings.output_dir)
        if free < settings.min_free_disk_gb:
            raise ApiError(
                507,
                f"Not enough disk space on Colab: {free:.1f} GB free, "
                f"at least {settings.min_free_disk_gb:g} GB needed. Delete old outputs first.",
            )
        require_ready(engine)
        job = jobs.create(result.scenes or [])
        return {"job_id": job.job_id, "warnings": result.warnings}

    @app.get("/batch/current")
    def current_batch() -> dict[str, Any] | None:
        """The newest job of this Colab run (or null), so the page can pick it up after a reload."""
        job = jobs.latest()
        return None if job is None else jobs.snapshot(job)

    @app.get("/batch/{job_id}")
    def get_batch(job_id: str) -> dict[str, Any]:
        job = jobs.get(job_id)
        if job is None:
            raise ApiError(404, "Job not found. It may be from an earlier Colab run.")
        return jobs.snapshot(job)

    @app.post("/batch/{job_id}/item/{output}", status_code=202)
    def regenerate_item(job_id: str, output: str) -> dict[str, Any]:
        require_ready(engine)
        return jobs.regenerate(job_id, nfc(output)).to_json()

    @app.get("/files/{job_id}/{output}")
    def batch_file(job_id: str, output: str) -> FileResponse:
        """Download one finished script (spec 2.3 D6)."""
        job = jobs.get(job_id)
        if job is None:
            raise ApiError(404, "Job not found. It may be from an earlier Colab run.")
        found = job.find(nfc(output))
        if found is None:
            raise ApiError(404, f"No script with output {output!r} in job {job_id}.")
        sp, sc = found
        path = jobs.script_path(job, sp, sc)
        if sc.status != "done" or not path.is_file():
            raise ApiError(409, f"{output} is not ready (status: {sc.status}).")
        return wav_response(path, sc.duration_sec)

    @app.get("/batch/{job_id}/zip")
    def batch_zip(job_id: str) -> StreamingResponse:
        """ZIP of every finished file, in scene folders, plus manifest.json (spec 2.1 #9)."""
        job = jobs.get(job_id)
        if job is None:
            raise ApiError(404, "Job not found. It may be from an earlier Colab run.")
        entries = manifest_entries(jobs.snapshot(job), jobs.job_dir(job))
        if not entries:
            raise ApiError(409, "No finished files yet.")
        log.info("zip %s: %d files", job_id, len(entries))
        return StreamingResponse(
            stream_zip(entries),
            media_type="application/zip",
            headers={
                "Content-Disposition": content_disposition(f"khmervox_{job_id}.zip"),
                "Cache-Control": "no-store",
            },
        )

    @app.post("/batch/{job_id}/cancel")
    def cancel_batch(job_id: str) -> dict[str, Any]:
        return jobs.snapshot(jobs.cancel(job_id))

    # ----- samples (spec 2.1 #4) -----

    @app.get("/samples")
    def list_samples() -> dict[str, Any]:
        return {"samples": [s.to_json() for s in samples.list()]}

    @app.post("/samples", status_code=201)
    def upload_sample(
        audio: Annotated[UploadFile, File()],
        id: Annotated[str, Form()] = "",  # noqa: A002 - field name from the spec
        transcript: Annotated[str | None, Form()] = None,
    ) -> dict[str, Any]:
        sample_id = check_sample_id(id)
        clean_transcript(transcript)  # fail before converting
        raw = read_upload(audio, settings.max_upload_mb)
        try:
            sample = samples.save(sample_id, raw, transcript, source="upload")
        finally:
            raw.unlink(missing_ok=True)
        log.info("sample %s saved (%.1fs)", sample.id, sample.duration_sec)
        return sample.to_json()

    @app.post("/samples/from-task", status_code=201)
    def sample_from_task(body: SampleFromTaskBody) -> dict[str, Any]:
        """ "Save as sample": keep a generated clip as a reference voice (spec 2.1 #2)."""
        task = find_task(body.task_id)
        if task.status != "done" or not task.path.is_file():
            raise ApiError(409, "Only a finished clip can be saved as a sample.")
        transcript = body.transcript if body.transcript is not None else task.text
        sample = samples.save(body.id, task.path, transcript, source="generated")
        log.info("sample %s saved from %s", sample.id, task.path.name)
        return sample.to_json()

    @app.get("/samples/export")
    def export_samples() -> StreamingResponse:
        """All saved samples as a ZIP, to keep them after Colab stops (import it again later)."""
        files, extra = export_files(samples)
        if not files:
            raise ApiError(409, "No saved samples to export yet.")
        name = f"khmervox_samples_{datetime.now().strftime('%Y%m%d-%H%M')}.zip"
        log.info("samples exported: %d files", len(files))
        return StreamingResponse(
            stream_files(files, extra),
            media_type="application/zip",
            headers={"Content-Disposition": content_disposition(name), "Cache-Control": "no-store"},
        )

    @app.post("/samples/import")
    def import_samples(
        file: Annotated[UploadFile, File()],
        replace: Annotated[bool, Form()] = False,
    ) -> dict[str, Any]:
        """Add samples from an exported ZIP. Existing ids are skipped unless ``replace``."""
        raw = read_upload(file, MAX_SAMPLES_ZIP_MB)
        try:
            report = import_zip(samples, raw, replace)
        finally:
            raw.unlink(missing_ok=True)
        log.info(
            "samples imported: %d, skipped %d, failed %d",
            len(report["imported"]),
            len(report["skipped"]),
            len(report["failed"]),
        )
        return report

    @app.post("/samples/copy", status_code=201)
    def copy_sample(body: SampleCopyBody) -> dict[str, Any]:
        """Let a speaker use a saved voice under its own id (Speakers panel: "Use saved…")."""
        sample = samples.copy(body.from_id, body.to_id)
        log.info("sample %s copied from %s", sample.id, body.from_id)
        return sample.to_json()

    @app.delete("/samples/{sample_id}")
    def delete_sample(sample_id: str) -> dict[str, Any]:
        samples.delete(sample_id)
        log.info("sample %s deleted", sample_id)
        return {"deleted": sample_id}

    @app.get("/samples/{sample_id}/audio")
    def sample_audio_file(sample_id: str) -> FileResponse:
        sample = samples.get(sample_id)
        if sample is None:
            raise ApiError(404, f"No saved sample named {sample_id!r}.")
        return FileResponse(samples.wav_path(sample.id), media_type="audio/wav", filename=f"{sample.id}.wav")

    @app.post("/tts", status_code=202)
    def tts(body: TtsBody) -> dict[str, Any]:
        """Start Text -> Speech (spec 2.3 B). Poll GET /tts/tasks/{task_id}, then fetch /audio."""
        text = check_text(body.text, settings.max_text_chars)
        description = check_description(body.description)
        seed = check_seed(body.seed)
        require_ready(engine)
        req = GenerateRequest(text=design_text(description, text), seed=seed)
        task = tasks.submit("tts", req, single_output_path(settings.output_dir, "tts"), text=text)
        return {"task_id": task.task_id}

    @app.post("/tts/clone", status_code=202)
    def tts_clone(
        text: Annotated[str, Form()],
        sample_audio: Annotated[UploadFile | None, File()] = None,
        sample_id: Annotated[str | None, Form()] = None,
        sample_text: Annotated[str | None, Form()] = None,
    ) -> dict[str, Any]:
        """Clone a voice (spec 2.3 C): an uploaded clip, or a saved sample by id.

        With a transcript, VoxCPM2 continues from the reference ("clone_transcript", the
        closest match); without one it clones the timbre only ("clone").
        """
        text = check_text(text, settings.max_text_chars)
        transcript = clean_transcript(sample_text)
        has_upload = sample_audio is not None and bool(sample_audio.filename)
        if has_upload == bool((sample_id or "").strip()):
            raise ApiError(422, "Give either an uploaded sample_audio or a saved sample_id.")
        require_ready(engine)

        cleanup = None
        if has_upload:
            assert sample_audio is not None
            raw = read_upload(sample_audio, settings.max_upload_mb)
            ref = settings.output_dir / "_single" / f".ref-{secrets.token_hex(6)}.wav"
            try:
                convert_to_reference_wav(raw, ref)
            finally:
                raw.unlink(missing_ok=True)

            def cleanup() -> None:
                ref.unlink(missing_ok=True)
        else:
            sid = check_sample_id(sample_id or "")
            sample = samples.get(sid)
            if sample is None:
                raise ApiError(404, f"No saved sample named {sid!r}. Upload it first.")
            ref = samples.wav_path(sid)
            transcript = transcript or sample.transcript

        req = GenerateRequest(
            text=text,
            reference_wav_path=str(ref),
            prompt_wav_path=str(ref) if transcript else None,
            prompt_text=transcript,
        )
        path = single_output_path(settings.output_dir, "clone")
        task = tasks.submit("clone", req, path, text=text, cleanup=cleanup)
        return {"task_id": task.task_id, "mode": "clone_transcript" if transcript else "clone"}

    def find_task(task_id: str) -> Task:
        task = tasks.get(task_id)
        if task is None:
            raise ApiError(404, "Task not found. It may be from an earlier Colab run.")
        return task

    @app.get("/tts/tasks/{task_id}")
    def tts_task(task_id: str) -> dict[str, Any]:
        return find_task(task_id).to_json()

    @app.get("/tts/tasks/{task_id}/audio")
    def tts_task_audio(task_id: str) -> FileResponse:
        task = find_task(task_id)
        if task.status != "done":
            raise ApiError(409, f"The audio is not ready (status: {task.status}).")
        if not task.path.is_file():
            raise ApiError(410, "The audio file is gone. Was the Colab runtime restarted?")
        return wav_response(task.path, task.duration_sec)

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
    engine = create_engine(
        settings.engine, settings.model_id, settings.cfg_value, settings.inference_timesteps
    )
    app = create_app(settings, engine)
    return app, engine, settings
