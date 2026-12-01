"""Shared cases: the frontend (frontend/src/lib/batch.test.ts) runs the same file."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend.validation import strip_jsonc, validate_batch

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "tests" / "validation_cases.json").read_text("utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_case(case: dict) -> None:
    r = validate_batch(
        case["input"],
        set(case["samples_with_audio"]),
        case.get("max_scripts", 5000),
        case.get("max_text_chars", 1000),
    )
    if "error_prefix" in case:
        assert len(r.errors) == 1 and r.errors[0].startswith(case["error_prefix"])
    else:
        assert r.errors == case["errors"]
    assert r.warnings == case["warnings"]
    assert r.ok == case["ok"]
    if case["ok"]:
        assert r.scenes == case["scenes"]
    else:
        assert r.scenes is None


def test_example_file_is_valid() -> None:
    text = (ROOT / "examples" / "batch.example.jsonc").read_text("utf-8")
    r = validate_batch(text, set())
    assert r.ok, r.errors
    assert [s["scene"] for s in r.scenes or []] == ["male", "female"]
    assert [s["speaker"] for s in r.scenes or []] == ["voice_1", "voice_2"]
    assert r.script_count == 3


def test_strip_jsonc_keeps_line_numbers() -> None:
    src = "[\n// c\n/* a\nb */ 1,\n]"
    out = strip_jsonc(src)
    assert out.count("\n") == src.count("\n")
    assert json.loads(out) == [1]


def test_invalid_json_message_has_line() -> None:
    r = validate_batch('[\n{"scene": "m",\n}x', set())
    assert r.errors[0].startswith("Invalid JSON:") and "line" in r.errors[0]
