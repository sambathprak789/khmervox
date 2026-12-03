"""Reference voices ("samples") stored by id (spec 4.4, 4.5).

Each sample is ``<samples_dir>/<id>.wav`` (mono 16 kHz, converted with ffmpeg), plus
``<id>.txt`` (transcript, optional) and ``<id>.json`` (upload time, duration, source).
Uploading the same id again replaces the sample.
"""

from __future__ import annotations

import json
import os
import secrets
import shutil
import subprocess
import tempfile
import threading
import zipfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Literal

import soundfile as sf

from .names import MAX_NAME_CHARS, NAME_RE, has_invisible, is_valid_name, nfc

SAMPLE_ID_RE = NAME_RE  # spec 5.4: Latin or Khmer letters, digits, _ or -
SAMPLE_RATE = 16000  # VoxCPM2 encodes reference audio at 16 kHz
IDEAL_MIN_SEC = 3.0
IDEAL_MAX_SEC = 30.0
MAX_TRANSCRIPT_CHARS = 1000

SampleSource = Literal["upload", "generated", "auto", "copy"]
SOURCES = ("upload", "generated", "auto", "copy")
MAX_IMPORT_FILE_MB = 50  # per WAV inside an imported ZIP
MAX_IMPORT_TOTAL_MB = 1000  # all files inside an imported ZIP, uncompressed


class SampleError(Exception):
    """A problem with an uploaded sample; the message is shown to the user."""

    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.status = status


@dataclass
class Sample:
    id: str
    transcript: str | None
    duration_sec: float
    warning: str | None
    uploaded_at: str
    source: SampleSource = "upload"

    def to_json(self) -> dict:
        return asdict(self)


def check_sample_id(sample_id: str) -> str:
    sample_id = nfc((sample_id or "").strip())
    if has_invisible(sample_id):
        raise SampleError("Sample id contains an invisible character (e.g. a zero-width space): retype it.")
    if not is_valid_name(sample_id):
        raise SampleError(
            f"Sample id must be 1–{MAX_NAME_CHARS} characters: Latin or Khmer letters, digits, _ or - "
            "(no spaces; e.g. voice_1 or សុខា)."
        )
    return sample_id


def clean_transcript(transcript: str | None) -> str | None:
    transcript = (transcript or "").strip()
    if len(transcript) > MAX_TRANSCRIPT_CHARS:
        raise SampleError(
            f"Transcript is too long ({len(transcript)} characters, max {MAX_TRANSCRIPT_CHARS})."
        )
    return transcript or None


def duration_warning(seconds: float) -> str | None:
    if seconds < IDEAL_MIN_SEC:
        return f"Shorter than {IDEAL_MIN_SEC:.0f} s: cloning works best with 3–30 s of clear speech."
    if seconds > IDEAL_MAX_SEC:
        return f"Longer than {IDEAL_MAX_SEC:.0f} s: cloning works best with 3–30 s of clear speech."
    return None


def convert_to_reference_wav(src: Path, dst: Path) -> float:
    """Any audio ffmpeg can read -> mono 16 kHz 16-bit WAV. Returns the duration in seconds."""
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise SampleError("ffmpeg is not installed on the server.", status=500)
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(f".{dst.stem}.{secrets.token_hex(4)}.wav")
    cmd = [
        ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(src), "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-sample_fmt", "s16",
        "-f", "wav", str(tmp),
    ]  # fmt: skip
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if proc.returncode != 0 or not tmp.is_file():
            raise SampleError("Could not read this audio file. Use WAV, MP3, M4A, OGG, FLAC or WEBM.")
        duration = float(sf.info(str(tmp)).duration)
        if duration < 0.3:
            raise SampleError("The audio is too short or silent.")
        os.replace(tmp, dst)
        return round(duration, 2)
    except subprocess.TimeoutExpired as exc:
        raise SampleError("Converting the audio took too long.") from exc
    finally:
        tmp.unlink(missing_ok=True)


class SampleStore:
    def __init__(self, samples_dir: Path) -> None:
        self.dir = samples_dir
        self.dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        # Returns the sample ids a running batch job uses; set by the job runner (M5).
        self.in_use: Callable[[], set[str]] = set

    def wav_path(self, sample_id: str) -> Path:
        return self.dir / f"{sample_id}.wav"

    def get(self, sample_id: str) -> Sample | None:
        sample_id = nfc(sample_id)
        if not is_valid_name(sample_id):
            return None
        wav = self.wav_path(sample_id)
        if not wav.is_file():
            return None
        meta_path = self.dir / f"{sample_id}.json"
        txt_path = self.dir / f"{sample_id}.txt"
        meta: dict = {}
        if meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text("utf-8"))
            except (OSError, ValueError):
                meta = {}
        duration = float(meta.get("duration_sec") or round(sf.info(str(wav)).duration, 2))
        transcript = txt_path.read_text("utf-8").strip() if txt_path.is_file() else None
        uploaded_at = meta.get("uploaded_at") or datetime.fromtimestamp(
            wav.stat().st_mtime, timezone.utc
        ).isoformat(timespec="seconds")
        return Sample(
            id=sample_id,
            transcript=transcript or None,
            duration_sec=duration,
            warning=duration_warning(duration),
            uploaded_at=uploaded_at,
            source=meta.get("source", "upload"),
        )

    def list(self) -> list[Sample]:
        ids = sorted(p.stem for p in self.dir.glob("*.wav") if is_valid_name(p.stem))
        return [s for s in (self.get(i) for i in ids) if s is not None]

    def save(
        self,
        sample_id: str,
        audio_file: Path,
        transcript: str | None,
        source: SampleSource = "upload",
    ) -> Sample:
        """Convert ``audio_file`` and store it under ``sample_id`` (replacing any old one)."""
        sample_id = check_sample_id(sample_id)
        transcript = clean_transcript(transcript)
        with self._lock:
            duration = convert_to_reference_wav(audio_file, self.wav_path(sample_id))
            txt = self.dir / f"{sample_id}.txt"
            if transcript:
                txt.write_text(transcript, "utf-8")
            else:
                txt.unlink(missing_ok=True)
            meta = {
                "duration_sec": duration,
                "uploaded_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "source": source,
            }
            (self.dir / f"{sample_id}.json").write_text(json.dumps(meta), "utf-8")
        sample = self.get(sample_id)
        assert sample is not None
        return sample

    def copy(self, from_id: str, to_id: str) -> Sample:
        """Use a saved sample under another id (e.g. voice_1 -> សុខា), replacing ``to_id``.

        The copy is independent: changing or deleting one does not touch the other.
        """
        from_id, to_id = check_sample_id(from_id), check_sample_id(to_id)
        if from_id == to_id:
            raise SampleError("Choose a different sample to copy from.")
        src = self.get(from_id)
        if src is None:
            raise SampleError(f"No saved sample named {from_id!r}.", status=404)
        with self._lock:
            tmp = self.dir / f".{to_id}.{secrets.token_hex(4)}.wav"
            shutil.copyfile(self.wav_path(from_id), tmp)
            os.replace(tmp, self.wav_path(to_id))
            txt = self.dir / f"{to_id}.txt"
            if src.transcript:
                txt.write_text(src.transcript, "utf-8")
            else:
                txt.unlink(missing_ok=True)
            meta = {
                "duration_sec": src.duration_sec,
                "uploaded_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "source": "copy",
                "copied_from": from_id,
            }
            (self.dir / f"{to_id}.json").write_text(json.dumps(meta, ensure_ascii=False), "utf-8")
        sample = self.get(to_id)
        assert sample is not None
        return sample

    def delete(self, sample_id: str) -> None:
        """Delete a sample (spec change 6.3). Generated clips are not touched."""
        sample_id = check_sample_id(sample_id)
        with self._lock:
            if not self.wav_path(sample_id).is_file():
                raise SampleError(f"No saved sample named {sample_id!r}.", status=404)
            if sample_id in self.in_use():
                raise SampleError(
                    f"{sample_id} is used by the running job. Wait until it finishes, or cancel it.",
                    status=409,
                )
            for ext in (".wav", ".txt", ".json"):
                (self.dir / f"{sample_id}{ext}").unlink(missing_ok=True)


# ----- export / import as ZIP -----


def export_files(store: SampleStore) -> tuple[list[tuple[Path, str]], dict[str, str]]:
    """Files for the samples ZIP: <id>.wav, <id>.txt, <id>.json, plus samples.json."""
    files: list[tuple[Path, str]] = []
    listing = []
    for sample in store.list():
        for ext in (".wav", ".txt", ".json"):
            path = store.dir / f"{sample.id}{ext}"
            if path.is_file():
                files.append((path, f"{sample.id}{ext}"))
        listing.append(sample.to_json())
    return files, {"samples.json": json.dumps(listing, ensure_ascii=False, indent=2)}


def import_zip(store: SampleStore, zip_path: Path, replace: bool) -> dict[str, list]:
    """Add the samples of a KhmerVox samples ZIP (or any ZIP of <id>.wav [+ <id>.txt]).

    Files may sit in one folder inside the ZIP. Each WAV is converted again with ffmpeg,
    so a broken file fails on its own. Existing ids are skipped unless ``replace``.
    """
    try:
        zf = zipfile.ZipFile(zip_path)
    except zipfile.BadZipFile as exc:
        raise SampleError("This is not a ZIP file.") from exc
    imported: list[str] = []
    skipped: list[dict[str, str]] = []
    failed: list[dict[str, str]] = []
    with zf:
        members: dict[str, dict[str, zipfile.ZipInfo]] = {}
        total = 0
        for info in zf.infolist():
            if info.is_dir():
                continue
            parts = PurePosixPath(info.filename.replace("\\", "/")).parts
            if not parts or ".." in parts or parts[0].startswith("/") or len(parts) > 2:
                continue  # nothing outside, nothing deeper than one folder
            name = parts[-1]
            if name.startswith(".") or name == "samples.json":
                continue
            stem, dot, ext = name.rpartition(".")
            if not dot or ext.lower() not in ("wav", "txt", "json"):
                continue
            total += info.file_size
            members.setdefault(nfc(stem), {})[ext.lower()] = info
        if total > MAX_IMPORT_TOTAL_MB * 1024 * 1024:
            raise SampleError(f"The ZIP holds more than {MAX_IMPORT_TOTAL_MB} MB of files.", status=413)
        if not any("wav" in m for m in members.values()):
            raise SampleError("No .wav samples found in this ZIP.")

        existing = {s.id for s in store.list()}
        for stem in sorted(members):
            files = members[stem]
            if "wav" not in files:
                continue
            try:
                sample_id = check_sample_id(stem)
            except SampleError as exc:
                failed.append({"id": stem, "reason": str(exc)})
                continue
            if sample_id in existing and not replace:
                skipped.append({"id": sample_id, "reason": "already exists"})
                continue
            if files["wav"].file_size > MAX_IMPORT_FILE_MB * 1024 * 1024:
                failed.append({"id": sample_id, "reason": f"larger than {MAX_IMPORT_FILE_MB} MB"})
                continue
            transcript = None
            if "txt" in files:
                transcript = zf.read(files["txt"]).decode("utf-8", "replace").strip() or None
            source: SampleSource = "upload"
            if "json" in files:
                try:
                    meta = json.loads(zf.read(files["json"]).decode("utf-8"))
                    if meta.get("source") in SOURCES:
                        source = meta["source"]
                except (ValueError, AttributeError):
                    pass
            fd, tmp_name = tempfile.mkstemp(prefix="khmervox-import-", suffix=".wav")
            tmp = Path(tmp_name)
            try:
                with os.fdopen(fd, "wb") as out, zf.open(files["wav"]) as src:
                    shutil.copyfileobj(src, out)
                store.save(sample_id, tmp, transcript, source=source)
                imported.append(sample_id)
            except SampleError as exc:
                failed.append({"id": sample_id, "reason": str(exc)})
            finally:
                tmp.unlink(missing_ok=True)
    return {"imported": imported, "skipped": skipped, "failed": failed}


def save_upload_to_temp(chunks, max_bytes: int, suffix: str) -> Path:  # type: ignore[no-untyped-def]
    """Write an uploaded file to a temp file, stopping at ``max_bytes`` (spec 6.4)."""
    fd, name = tempfile.mkstemp(prefix="khmervox-upload-", suffix=suffix)
    path = Path(name)
    size = 0
    try:
        with os.fdopen(fd, "wb") as out:
            for chunk in chunks:
                size += len(chunk)
                if size > max_bytes:
                    raise SampleError(f"The file is larger than {max_bytes // (1024 * 1024)} MB.", status=413)
                out.write(chunk)
        if size == 0:
            raise SampleError("The uploaded file is empty.")
        return path
    except BaseException:
        path.unlink(missing_ok=True)
        raise
