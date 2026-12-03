"""ZIP of a job's finished files (spec 2.1 #9, 5.4): ``<scene>/<output>`` + ``manifest.json``.

The ZIP is streamed while it is written (WAV is stored, not compressed), so the first bytes
leave at once and a large dataset is not held back by the tunnel's 100-second limit.
"""

from __future__ import annotations

import json
import zipfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any

CHUNK = 1 << 20


class _Pipe:
    """A write-only, non-seekable file object for ZipFile; collects bytes to hand out."""

    def __init__(self) -> None:
        self._chunks: list[bytes] = []
        self._written = 0

    def write(self, b: bytes) -> int:
        self._chunks.append(bytes(b))
        self._written += len(b)
        return len(b)

    def tell(self) -> int:
        return self._written

    def flush(self) -> None:
        pass

    def take(self) -> bytes:
        data = b"".join(self._chunks)
        self._chunks.clear()
        return data


def manifest_entries(job: dict[str, Any], job_dir: Path) -> list[tuple[Path, str, dict[str, Any]]]:
    """(file on disk, path in the ZIP, manifest row) for every finished script that has a file."""
    out = []
    for sp in job["scenes"]:
        for sc in sp["scripts"]:
            path = job_dir / sp["scene"] / sc["output"]
            if sc["status"] == "done" and path.is_file():
                row = {
                    "output": sc["output"],
                    "scene": sp["scene"],
                    "speaker": sp["speaker_id"],
                    "text": sc["text"],
                    "mode": sc["mode"],
                    "duration_sec": sc["duration_sec"],
                }
                out.append((path, f"{sp['scene']}/{sc['output']}", row))
    return out


def stream_files(files: list[tuple[Path, str]], extra: dict[str, str]) -> Iterator[bytes]:
    """Stream a ZIP of ``(file on disk, path in the ZIP)`` plus small text files (``extra``)."""
    pipe = _Pipe()
    with zipfile.ZipFile(pipe, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:  # type: ignore[arg-type]
        for path, arcname in files:
            info = zipfile.ZipInfo.from_file(path, arcname)
            info.compress_type = zipfile.ZIP_STORED
            with path.open("rb") as src, zf.open(info, "w") as dst:
                while chunk := src.read(CHUNK):
                    dst.write(chunk)
                    data = pipe.take()
                    if data:
                        yield data
        for arcname, text in extra.items():
            zf.writestr(arcname, text)
    yield pipe.take()


def stream_zip(entries: list[tuple[Path, str, dict[str, Any]]]) -> Iterator[bytes]:
    """A job's ZIP: the files plus manifest.json, one row per file (spec 5.4)."""
    manifest = [row for _, _, row in entries]
    yield from stream_files(
        [(path, arcname) for path, arcname, _ in entries],
        {"manifest.json": json.dumps(manifest, ensure_ascii=False, indent=2)},
    )
