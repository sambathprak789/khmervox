"""Batch JSON: JSONC parsing and validation (spec 5.4).

Format: an array of scenes ``{"scene", "description", "speaker", "seed", "scripts"}``;
"scene" is the folder name, "speaker" the id of a saved reference voice.

The frontend has the same rules in ``frontend/src/lib/batch.ts``. Both are tested against
``tests/validation_cases.json`` so they give the same messages, word for word.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from .names import (
    MAX_NAME_CHARS,
    MAX_OUTPUT_BYTES,
    MAX_OUTPUT_CHARS,
    NAME_RE,  # scene (folder name) and speaker (voice id): Latin or Khmer
    OUTPUT_RE,  # file name, no folders
    has_invisible,
    nfc,
)

MAX_SEED = 2**31 - 1
MAX_DESCRIPTION_CHARS = 300

SCENE_KEYS = ("scene", "description", "speaker", "seed", "scripts")
SCRIPT_KEYS = ("text", "output")


def strip_jsonc(text: str) -> str:
    """Remove // and /* */ comments and trailing commas, leaving strings untouched.

    Removed characters become spaces (newlines are kept), so JSON error positions still
    point at the right line.
    """
    out: list[str] = []
    i, n = 0, len(text)
    in_string = False
    pending_comma: int | None = None  # index in ``out`` of a comma that may be trailing
    while i < n:
        c = text[i]
        if in_string:
            out.append(c)
            if c == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if c == '"':
                in_string = False
            i += 1
            continue
        if c == "/" and i + 1 < n and text[i + 1] == "/":
            while i < n and text[i] != "\n":
                out.append(" ")
                i += 1
            continue
        if c == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            end = n if end == -1 else end + 2
            out.extend("\n" if ch == "\n" else " " for ch in text[i:end])
            i = end
            continue
        if c in " \t\r\n":
            out.append(c)
            i += 1
            continue
        if c in "]}" and pending_comma is not None:
            out[pending_comma] = " "
        pending_comma = len(out) if c == "," else None
        if c == '"':
            in_string = True
        out.append(c)
        i += 1
    return "".join(out)


@dataclass
class ValidationResult:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    scenes: list[dict[str, Any]] | None = None  # normalized batch, only when there are no errors
    script_count: int = 0

    @property
    def ok(self) -> bool:
        return not self.errors

    def to_json(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "errors": self.errors,
            "warnings": self.warnings,
            "scenes": self.scenes,
            "script_count": self.script_count,
        }


def _is_int(v: Any) -> bool:
    if isinstance(v, bool):
        return False
    return isinstance(v, int) or (isinstance(v, float) and v.is_integer())


def _norm(v: Any) -> Any:
    """Names are compared and stored in Unicode NFC (same Khmer name, one folder)."""
    return nfc(v) if isinstance(v, str) else v


def _text_len(s: str) -> int:
    return len(s)  # code points, same as Array.from(s).length in the frontend


def parse_jsonc(text: str) -> Any:
    """Parse JSONC. Raises ValueError("Invalid JSON: ...")."""
    text = text.lstrip("﻿")
    try:
        return json.loads(strip_jsonc(text))
    except json.JSONDecodeError as exc:
        raise ValueError(f"Invalid JSON: {exc.msg} (line {exc.lineno}, column {exc.colno})") from exc


def validate_batch(
    text: str,
    samples_with_audio: set[str] | frozenset[str],
    max_scripts: int = 5000,
    max_text_chars: int = 1000,
) -> ValidationResult:
    res = ValidationResult()
    try:
        data = parse_jsonc(text)
    except ValueError as exc:
        res.errors.append(str(exc))
        return res
    validate_data(data, samples_with_audio, max_scripts, max_text_chars, res)
    return res


def validate_data(
    data: Any,
    samples_with_audio: set[str] | frozenset[str],
    max_scripts: int,
    max_text_chars: int,
    res: ValidationResult,
) -> None:
    err, warn = res.errors.append, res.warnings.append
    if not isinstance(data, list):
        err('The JSON must be an array of scenes: [ { "scene": ..., "scripts": [...] } ]')
        return
    if not data:
        err("The array is empty: add at least one scene")
        return

    scenes: list[dict[str, Any]] = []
    seen_scenes: dict[str, str] = {}  # lower-case name -> first spelling
    seen_outputs: dict[str, str] = {}  # lower-case output -> where
    auto_ids: dict[str, str] = {}  # lower-case automatic speaker id -> where
    auto_count: dict[str, int] = {}  # lower-case scene -> entries without "speaker" so far
    total = 0

    # A scene may appear in several entries (e.g. one per speaker); they share one folder.
    # Messages then say "market #2" for the second "market" entry.
    scene_total: dict[str, int] = {}
    for sp in data:
        nm = _norm(sp.get("scene")) if isinstance(sp, dict) else None
        if isinstance(nm, str) and nm.strip():
            scene_total[nm.lower()] = scene_total.get(nm.lower(), 0) + 1
    scene_seen: dict[str, int] = {}

    for si, sp in enumerate(data):
        name = _norm(sp.get("scene")) if isinstance(sp, dict) else None
        if isinstance(name, str) and name.strip():
            nth = scene_seen[name.lower()] = scene_seen.get(name.lower(), 0) + 1
            sw = f"{name} #{nth}" if scene_total[name.lower()] > 1 else name
        else:
            sw = f"scene #{si + 1}"
        if not isinstance(sp, dict):
            err(f"{sw}: must be an object")
            continue
        if "sample" in sp:
            # Before December 2026 the keys were "speaker" (now "scene") and "sample" (now "speaker").
            old = sp.get("speaker")
            ow = old if isinstance(old, str) and old.strip() and "scene" not in sp else sw
            err(f'{ow}: old format: rename "speaker" to "scene" and "sample" to "speaker"')
            continue

        # scene name
        good_name = False
        if "scene" not in sp:
            hint = (
                ' (the old "speaker" key is now "scene"; "speaker" is the voice id)'
                if "speaker" in sp
                else ""
            )
            err(f'{sw}: "scene" is missing{hint}')
        elif not isinstance(name, str):
            err(f'{sw}: "scene" must be text')
        elif not name.strip():
            err(f'{sw}: "scene" is empty')
        elif _text_len(name) > MAX_NAME_CHARS:
            err(f'{sw}: "scene" is longer than {MAX_NAME_CHARS} characters')
        elif has_invisible(name):
            err(f'{sw}: "scene" contains an invisible character (e.g. a zero-width space): retype it')
        elif not NAME_RE.fullmatch(name):
            err(
                f'{sw}: "scene" may only use Latin or Khmer letters, digits, _ or - '
                "(no spaces; it is a folder name)"
            )
        else:
            key = name.lower()
            first = seen_scenes.setdefault(key, name)
            if first != name:
                err(f'{sw}: "scene" must be spelled exactly like "{first}" (same folder)')
            else:
                good_name = True

        for k in sp:
            if k not in SCENE_KEYS:
                warn(f'{sw}: unknown field "{k}" (ignored)')

        # speaker: the id of a saved reference voice
        voice = _norm(sp.get("speaker"))
        voice_ok = False
        if voice is not None:
            if not isinstance(voice, str):
                err(f'{sw}: "speaker" must be text')
            elif not voice.strip():
                voice = None
            elif has_invisible(voice):
                err(f'{sw}: "speaker" contains an invisible character (e.g. a zero-width space): retype it')
            elif _text_len(voice) > MAX_NAME_CHARS or not NAME_RE.fullmatch(voice):
                err(
                    f'{sw}: "speaker" may only use Latin or Khmer letters, digits, _ or - '
                    f"(no spaces, max {MAX_NAME_CHARS} characters)"
                )
            else:
                voice_ok = True

        # description
        desc = sp.get("description")
        desc_text = ""
        if desc is not None:
            if not isinstance(desc, str):
                err(f'{sw}: "description" must be text')
            else:
                desc_text = desc.strip()
                if _text_len(desc_text) > MAX_DESCRIPTION_CHARS:
                    err(
                        f'{sw}: "description" is too long ({_text_len(desc_text)} characters, '
                        f"max {MAX_DESCRIPTION_CHARS})"
                    )

        # seed
        seed = sp.get("seed")
        if seed is not None and not (_is_int(seed) and 0 <= seed <= MAX_SEED):
            err(f'{sw}: "seed" must be a whole number from 0 to {MAX_SEED}')
            seed = None

        # a voice is needed: uploaded speaker audio, or a description
        has_audio = voice_ok and voice in samples_with_audio
        if not has_audio and not desc_text and (voice is None or voice_ok):
            if voice is None:
                err(f'{sw}: no voice: add a "speaker" with uploaded audio, or a "description"')
            else:
                err(f'{sw}: no voice: speaker "{voice}" has no uploaded audio and there is no description')

        # The voice id: "speaker", or an automatic one per entry for voice design (spec 5.3):
        # auto_<scene> for the first entry of a scene without "speaker", then auto_<scene>_2, ...
        speaker_id = voice if voice_ok else None
        if good_name and speaker_id is None:
            k = auto_count[name.lower()] = auto_count.get(name.lower(), 0) + 1
            speaker_id = f"auto_{name}" if k == 1 else f"auto_{name}_{k}"
            if speaker_id.lower() in auto_ids:
                err(
                    f'{sw}: the automatic speaker id "{speaker_id}" is also used by '
                    f'{auto_ids[speaker_id.lower()]}: add a "speaker"'
                )
            else:
                auto_ids[speaker_id.lower()] = sw

        # scripts
        scripts = sp.get("scripts")
        norm_scripts: list[dict[str, str]] = []
        if "scripts" not in sp:
            err(f'{sw}: "scripts" is missing')
            scripts = []
        elif not isinstance(scripts, list):
            err(f'{sw}: "scripts" must be a list')
            scripts = []
        elif not scripts:
            err(f'{sw}: "scripts" is empty')

        for ki, sc in enumerate(scripts):
            out = _norm(sc.get("output")) if isinstance(sc, dict) else None
            w = f"{sw} › script {ki + 1}" + (f" ({out})" if isinstance(out, str) and out else "")
            total += 1
            if not isinstance(sc, dict):
                err(f"{w}: must be an object")
                continue
            for k in sc:
                if k not in SCRIPT_KEYS:
                    warn(f'{w}: unknown field "{k}" (ignored)')

            text = sc.get("text")
            if "text" not in sc:
                err(f'{w}: "text" is missing')
            elif not isinstance(text, str):
                err(f'{w}: "text" must be text')
            elif not text.strip():
                err(f'{w}: "text" is empty')
            elif _text_len(text.strip()) > max_text_chars:
                err(f'{w}: "text" is too long ({_text_len(text.strip())} characters, max {max_text_chars})')

            if "output" not in sc:
                err(f'{w}: "output" is missing')
            elif not isinstance(out, str):
                err(f'{w}: "output" must be text')
            elif not out:
                err(f'{w}: "output" is empty')
            elif _text_len(out) > MAX_OUTPUT_CHARS:
                err(f'{w}: "output" is longer than {MAX_OUTPUT_CHARS} characters')
            elif len(out.encode("utf-8")) > MAX_OUTPUT_BYTES:
                err(
                    f'{w}: "output" is too long for a file name '
                    f"({len(out.encode('utf-8'))} bytes in UTF-8, max {MAX_OUTPUT_BYTES})"
                )
            elif has_invisible(out):
                err(f'{w}: "output" contains an invisible character (e.g. a zero-width space): retype it')
            elif not OUTPUT_RE.fullmatch(out):
                err(
                    f'{w}: "output" may only use Latin or Khmer letters, digits, _ - and . '
                    "(no spaces or folders)"
                )
            elif ".." in out:
                err(f'{w}: "output" must not contain ".."')
            elif not out.lower().endswith(".wav"):
                err(f'{w}: "output" must end with .wav')
            elif len(out) == 4:
                err(f'{w}: "output" needs a name before .wav')
            else:
                key = out.lower()
                if key in seen_outputs:
                    err(f"{w}: duplicate output (also {seen_outputs[key]})")
                else:
                    seen_outputs[key] = w
                    if isinstance(text, str):
                        norm_scripts.append({"text": text.strip(), "output": out})

        if good_name:
            scenes.append(
                {
                    "scene": name,
                    "description": desc_text or None,
                    "speaker": voice if voice_ok else None,
                    "speaker_id": speaker_id,
                    "seed": int(seed) if seed is not None else None,
                    "scripts": norm_scripts,
                }
            )

    res.script_count = total
    if total > max_scripts:
        err(f"Too many scripts: {total} (max {max_scripts})")
    if not res.errors:
        res.scenes = scenes
