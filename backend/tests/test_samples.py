from __future__ import annotations

import io
import subprocess
import time
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.tts_engine import FakeEngine, GenerateRequest

from .conftest import TEST_KEY

KHMER = "សួស្ដី ខ្ញុំឈ្មោះ មករា"


def tone_bytes(seconds: float, sr: int = 44100, channels: int = 2, fmt: str = "WAV") -> bytes:
    t = np.arange(int(sr * seconds)) / sr
    mono = 0.2 * np.sin(2 * np.pi * 220 * t)
    data = np.stack([mono] * channels, axis=1) if channels > 1 else mono
    buf = io.BytesIO()
    sf.write(buf, data, sr, format=fmt)
    return buf.getvalue()


def mp3_bytes(tmp_path: Path, seconds: float = 4.0) -> bytes:
    wav = tmp_path / "in.wav"
    wav.write_bytes(tone_bytes(seconds))
    out = tmp_path / "in.mp3"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), str(out)], check=True)
    return out.read_bytes()


def upload(c: TestClient, sid: str, data: bytes, name: str = "voice.wav", transcript: str | None = None):  # type: ignore[no-untyped-def]
    form = {"id": sid}
    if transcript is not None:
        form["transcript"] = transcript
    return c.post("/samples", data=form, files={"audio": (name, data, "application/octet-stream")})


def wait_task(c: TestClient, task_id: str) -> dict:
    for _ in range(500):
        body = c.get(f"/tts/tasks/{task_id}").json()
        if body["status"] in ("done", "error"):
            return body
        time.sleep(0.01)
    raise AssertionError("task did not finish")


# ----- /samples -----


def test_upload_converts_to_16k_mono(client: TestClient, settings: Settings) -> None:
    r = upload(client, "voice_1", tone_bytes(5.0), transcript=f"  {KHMER} ")
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["id"] == "voice_1"
    assert body["transcript"] == KHMER
    assert body["duration_sec"] == pytest.approx(5.0, abs=0.05)
    assert body["warning"] is None
    assert body["source"] == "upload"
    info = sf.info(settings.samples_dir / "voice_1.wav")
    assert (info.samplerate, info.channels, info.subtype) == (16000, 1, "PCM_16")
    assert (settings.samples_dir / "voice_1.txt").read_text("utf-8") == KHMER


def test_upload_mp3(client: TestClient, tmp_path: Path) -> None:
    r = upload(client, "voice_mp3", mp3_bytes(tmp_path), name="phone.mp3")
    assert r.status_code == 201, r.text
    assert r.json()["transcript"] is None


def test_list_and_audio(client: TestClient) -> None:
    upload(client, "b_voice", tone_bytes(4))
    upload(client, "a_voice", tone_bytes(4), transcript=KHMER)
    ids = [s["id"] for s in client.get("/samples").json()["samples"]]
    assert ids == ["a_voice", "b_voice"]
    r = client.get("/samples/a_voice/audio")
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    assert client.get("/samples/nope/audio").status_code == 404


def test_reupload_replaces_and_clears_transcript(client: TestClient, settings: Settings) -> None:
    upload(client, "voice_1", tone_bytes(4), transcript=KHMER)
    r = upload(client, "voice_1", tone_bytes(6))
    assert r.json()["duration_sec"] == pytest.approx(6.0, abs=0.05)
    assert r.json()["transcript"] is None
    assert not (settings.samples_dir / "voice_1.txt").exists()
    assert len(client.get("/samples").json()["samples"]) == 1


@pytest.mark.parametrize("seconds,word", [(1.0, "Shorter"), (35.0, "Longer")])
def test_duration_warning(client: TestClient, seconds: float, word: str) -> None:
    r = upload(client, "voice_w", tone_bytes(seconds, sr=16000, channels=1))
    assert r.status_code == 201
    assert r.json()["warning"].startswith(word)


@pytest.mark.parametrize("bad", ["", "a/b", "../x", "voice 1", "សុ ខា", "សុខា។", "x" * 65])
def test_bad_sample_id(client: TestClient, bad: str) -> None:
    r = upload(client, bad, tone_bytes(4))
    assert r.status_code == 422
    assert "Sample id" in r.json()["error"]


def test_not_audio(client: TestClient) -> None:
    r = upload(client, "voice_x", b"this is not audio", name="notes.txt")
    assert r.status_code == 422
    assert "Could not read this audio file" in r.json()["error"]


def test_empty_file(client: TestClient) -> None:
    r = upload(client, "voice_x", b"")
    assert r.status_code == 422


def test_too_large(settings: Settings, engine: FakeEngine) -> None:
    s = Settings(**{**settings.__dict__, "max_upload_mb": 1})
    c = TestClient(create_app(s, engine), base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    r = upload(c, "voice_big", tone_bytes(20, sr=48000))  # ~7.7 MB
    assert r.status_code == 413
    assert "larger than 1 MB" in r.json()["error"]


def test_samples_need_login(anon: TestClient) -> None:
    assert anon.get("/samples").status_code == 401
    assert upload(anon, "voice_1", tone_bytes(4)).status_code == 401


# ----- /tts/clone -----


def clone(c: TestClient, **form):  # type: ignore[no-untyped-def]
    files = None
    if "sample_audio" in form:
        files = {"sample_audio": ("ref.wav", form.pop("sample_audio"), "audio/wav")}
    return c.post("/tts/clone", data=form, files=files)


def test_clone_with_upload_and_transcript(settings: Settings, engine: FakeEngine) -> None:
    c = TestClient(create_app(settings, engine), base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    r = clone(c, text=KHMER, sample_audio=tone_bytes(5), sample_text="hello there")
    assert r.status_code == 202, r.text
    assert r.json()["mode"] == "clone_transcript"
    task = wait_task(c, r.json()["task_id"])
    assert task["status"] == "done" and task["kind"] == "clone"
    assert task["filename"].startswith("clone_")
    req: GenerateRequest = engine.calls[-1]
    assert req.text == KHMER
    assert req.reference_wav_path == req.prompt_wav_path
    assert req.prompt_text == "hello there"
    # The one-off reference is deleted afterwards and never becomes a saved sample.
    assert not Path(req.reference_wav_path).exists()
    assert c.get("/samples").json()["samples"] == []
    audio = c.get(f"/tts/tasks/{task['task_id']}/audio")
    assert sf.info(io.BytesIO(audio.content)).samplerate == 48000


def test_clone_with_upload_no_transcript(settings: Settings, engine: FakeEngine) -> None:
    c = TestClient(create_app(settings, engine), base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    r = clone(c, text="hi", sample_audio=tone_bytes(4))
    assert r.json()["mode"] == "clone"
    wait_task(c, r.json()["task_id"])
    req = engine.calls[-1]
    assert req.reference_wav_path and req.prompt_wav_path is None and req.prompt_text is None


def test_clone_with_saved_sample_uses_its_transcript(settings: Settings, engine: FakeEngine) -> None:
    c = TestClient(create_app(settings, engine), base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    upload(c, "voice_1", tone_bytes(4), transcript=KHMER)
    r = clone(c, text="hi", sample_id="voice_1")
    assert r.status_code == 202 and r.json()["mode"] == "clone_transcript"
    wait_task(c, r.json()["task_id"])
    req = engine.calls[-1]
    assert req.reference_wav_path == str(settings.samples_dir / "voice_1.wav")
    assert req.prompt_text == KHMER
    assert Path(req.reference_wav_path).exists()  # saved samples are kept
    # An explicit transcript wins over the saved one.
    wait_task(c, clone(c, text="hi", sample_id="voice_1", sample_text="other").json()["task_id"])
    assert engine.calls[-1].prompt_text == "other"


def test_clone_needs_exactly_one_source(client: TestClient) -> None:
    assert clone(client, text="hi").status_code == 422
    r = clone(client, text="hi", sample_id="voice_1", sample_audio=tone_bytes(4))
    assert r.status_code == 422
    assert "either" in r.json()["error"]


def test_clone_unknown_sample(client: TestClient) -> None:
    r = clone(client, text="hi", sample_id="nope")
    assert r.status_code == 404


def test_clone_checks_text(client: TestClient) -> None:
    assert clone(client, text="  ", sample_id="voice_1").status_code == 422


# ----- Save as sample -----


def test_save_tts_clip_as_sample(client: TestClient, settings: Settings) -> None:
    r = client.post("/tts", json={"text": KHMER, "description": "male voice", "seed": 42})
    task = wait_task(client, r.json()["task_id"])
    r = client.post("/samples/from-task", json={"task_id": task["task_id"], "id": "voice_1"})
    assert r.status_code == 201, r.text
    body = r.json()
    # The transcript is the text that was read, without the voice description.
    assert body["transcript"] == KHMER
    assert body["source"] == "generated"
    assert sf.info(settings.samples_dir / "voice_1.wav").samplerate == 16000
    # The original 48 kHz clip is still there to download.
    assert client.get(f"/tts/tasks/{task['task_id']}/audio").status_code == 200


def test_save_as_sample_custom_transcript_and_errors(client: TestClient) -> None:
    task = wait_task(client, client.post("/tts", json={"text": "hi"}).json()["task_id"])
    r = client.post(
        "/samples/from-task", json={"task_id": task["task_id"], "id": "v2", "transcript": "edited"}
    )
    assert r.json()["transcript"] == "edited"
    r = client.post("/samples/from-task", json={"task_id": task["task_id"], "id": "bad id"})
    assert r.status_code == 422
    r = client.post("/samples/from-task", json={"task_id": "nope", "id": "v3"})
    assert r.status_code == 404


# ----- delete (spec change 6.3) -----


def test_delete_sample(client: TestClient, settings: Settings) -> None:
    upload(client, "voice_1", tone_bytes(4), transcript=KHMER)
    upload(client, "voice_2", tone_bytes(4))
    r = client.delete("/samples/voice_1")
    assert r.status_code == 200 and r.json() == {"deleted": "voice_1"}
    assert [s["id"] for s in client.get("/samples").json()["samples"]] == ["voice_2"]
    assert not any(settings.samples_dir.glob("voice_1.*"))
    assert client.delete("/samples/voice_1").status_code == 404


def test_delete_keeps_generated_clips(client: TestClient, settings: Settings) -> None:
    task = wait_task(client, client.post("/tts", json={"text": "hi"}).json()["task_id"])
    client.post("/samples/from-task", json={"task_id": task["task_id"], "id": "voice_1"})
    assert client.delete("/samples/voice_1").status_code == 200
    assert client.get(f"/tts/tasks/{task['task_id']}/audio").status_code == 200


def test_delete_refused_while_job_uses_it(client: TestClient) -> None:
    upload(client, "voice_1", tone_bytes(4))
    client.app.state.samples.in_use = lambda: {"voice_1"}  # type: ignore[attr-defined]
    r = client.delete("/samples/voice_1")
    assert r.status_code == 409
    assert "used by the running job" in r.json()["error"]
    assert len(client.get("/samples").json()["samples"]) == 1


def test_delete_bad_id(client: TestClient) -> None:
    assert client.delete("/samples/a.b").status_code == 422


def test_delete_needs_login(anon: TestClient) -> None:
    assert anon.delete("/samples/voice_1").status_code == 401


# ----- Khmer ids -----


def test_khmer_sample_id(client: TestClient, settings: Settings) -> None:
    r = upload(client, "សុខា_១", tone_bytes(4))
    assert r.status_code == 201, r.text
    assert (settings.samples_dir / "សុខា_១.wav").is_file()
    assert [s["id"] for s in client.get("/samples").json()["samples"]] == ["សុខា_១"]
    assert client.get("/samples/សុខា_១/audio").status_code == 200
    assert client.delete("/samples/សុខា_១").status_code == 200


def test_sample_id_with_zero_width_space(client: TestClient) -> None:
    r = upload(client, "សុ\u200bខា", tone_bytes(4))
    assert r.status_code == 422
    assert "invisible character" in r.json()["error"]


def test_sample_id_is_nfc_normalized(client: TestClient, settings: Settings) -> None:
    # Same name with the combining marks in another order: one sample.
    upload(client, "ក\u17dd\u17d2ក", tone_bytes(4))
    assert (settings.samples_dir / "ក\u17d2\u17ddក.wav").is_file()
    assert client.get("/samples/ក\u17dd\u17d2ក/audio").status_code == 200


# ----- use a saved sample under another id -----


def test_copy_sample_for_a_speaker(client: TestClient, settings: Settings) -> None:
    upload(client, "voice_1", tone_bytes(5), transcript=KHMER)
    r = client.post("/samples/copy", json={"from_id": "voice_1", "to_id": "សុខា"})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["id"] == "សុខា" and body["source"] == "copy"
    assert body["transcript"] == KHMER
    assert body["duration_sec"] == pytest.approx(5.0, abs=0.05)
    assert (settings.samples_dir / "សុខា.wav").read_bytes() == (
        settings.samples_dir / "voice_1.wav"
    ).read_bytes()
    # Independent copies: deleting one keeps the other.
    assert client.delete("/samples/voice_1").status_code == 200
    assert [s["id"] for s in client.get("/samples").json()["samples"]] == ["សុខា"]


def test_copy_replaces_and_clears_transcript(client: TestClient) -> None:
    upload(client, "voice_1", tone_bytes(4))
    upload(client, "សុខា", tone_bytes(6), transcript="old")
    body = client.post("/samples/copy", json={"from_id": "voice_1", "to_id": "សុខា"}).json()
    assert body["transcript"] is None
    assert body["duration_sec"] == pytest.approx(4.0, abs=0.05)


def test_copy_errors(client: TestClient) -> None:
    upload(client, "voice_1", tone_bytes(4))
    assert client.post("/samples/copy", json={"from_id": "nope", "to_id": "x"}).status_code == 404
    assert client.post("/samples/copy", json={"from_id": "voice_1", "to_id": "voice_1"}).status_code == 422
    assert client.post("/samples/copy", json={"from_id": "voice_1", "to_id": "a b"}).status_code == 422
