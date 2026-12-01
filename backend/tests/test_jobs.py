from __future__ import annotations

import json
import threading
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
from .test_samples import tone_bytes, upload


def make_client(settings: Settings, engine: FakeEngine) -> TestClient:
    c = TestClient(create_app(settings, engine), base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    return c


@pytest.fixture
def slow_engine() -> FakeEngine:
    e = FakeEngine(delay_sec=0.05)
    e.load()
    return e


def batch(*scenes: dict) -> str:
    return json.dumps(list(scenes), ensure_ascii=False)


def scene(name: str, n: int, **kw) -> dict:  # type: ignore[no-untyped-def]
    d = {
        "scene": name,
        "description": f"voice of {name}",
        "scripts": [{"text": f"សួស្ដី {i}", "output": f"{name[0]}_{i:04d}.wav"} for i in range(1, n + 1)],
    }
    d.update(kw)
    return d


def wait_job(c: TestClient, job_id: str, timeout: float = 10) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body = c.get(f"/batch/{job_id}").json()
        if body["status"] == "finished":
            return body
        time.sleep(0.02)
    raise AssertionError("job did not finish")


def scripts_of(job: dict) -> dict[str, dict]:
    return {sc["output"]: sc for sp in job["scenes"] for sc in sp["scripts"]}


def test_design_once_then_clone(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    r = c.post("/batch", content=batch(scene("male", 3, speaker="voice_1", seed=7)))
    assert r.status_code == 202, r.text
    job = wait_job(c, r.json()["job_id"])
    sc = scripts_of(job)
    assert [sc[o]["mode"] for o in ("m_0001.wav", "m_0002.wav", "m_0003.wav")] == [
        "design",
        "clone_transcript",
        "clone_transcript",
    ]
    assert all(s["status"] == "done" and s["attempts"] == 1 for s in sc.values())
    # First call: description + seed; the rest clone the first clip with its text as transcript.
    first, second = engine.calls[0], engine.calls[1]
    assert first == GenerateRequest(text="(voice of male)សួស្ដី 1", seed=7)
    assert second.reference_wav_path == str(settings.samples_dir / "voice_1.wav")
    assert second.prompt_text == "សួស្ដី 1"
    saved = c.get("/samples").json()["samples"]
    assert [(s["id"], s["source"], s["transcript"]) for s in saved] == [("voice_1", "auto", "សួស្ដី 1")]
    assert job["progress"] == 100
    assert job["counts"] == {"pending": 0, "running": 0, "done": 3, "error": 0, "total": 3}


def test_auto_sample_id_and_default_seed(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    job = wait_job(c, c.post("/batch", content=batch(scene("kid", 2))).json()["job_id"])
    assert job["scenes"][0]["speaker_id"] == "auto_kid"
    assert engine.calls[0].seed == 42
    assert [s["id"] for s in c.get("/samples").json()["samples"]] == ["auto_kid"]


def test_uploaded_sample_is_cloned(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    upload(c, "voice_1", tone_bytes(4))  # no transcript
    job = wait_job(c, c.post("/batch", content=batch(scene("male", 2, speaker="voice_1"))).json()["job_id"])
    assert {s["mode"] for s in scripts_of(job).values()} == {"clone"}
    assert job["scenes"][0]["mode"] == "clone"
    assert engine.calls[0].prompt_text is None


def test_files_and_job_json(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    body = batch(scene("male", 2, speaker="voice_1"), scene("female", 1, speaker="voice_2"))
    job_id = c.post("/batch", content=body.encode("utf-8")).json()["job_id"]
    job = wait_job(c, job_id)
    d = settings.output_dir / job_id
    for rel in ("male/m_0001.wav", "male/m_0002.wav", "female/f_0001.wav"):
        info = sf.info(d / rel)
        assert (info.samplerate, info.channels, info.subtype) == (48000, 1, "PCM_16")
    on_disk = json.loads((d / "job.json").read_text("utf-8"))
    assert on_disk["counts"] == job["counts"]
    assert "សួស្ដី 1" in (d / "job.json").read_text("utf-8")  # UTF-8, not \\u escapes
    assert [sp["counts"]["done"] for sp in job["scenes"]] == [2, 1]


def test_server_validates_again(client: TestClient) -> None:
    r = client.post("/batch", content='[{"scene":"male","scripts":[{"text":"","output":"a.mp3"}]}]')
    assert r.status_code == 422
    body = r.json()
    assert body["error"] == "The batch has 3 problems."
    assert 'male › script 1 (a.mp3): "output" must end with .wav' in body["details"]


def test_jsonc_body_and_warnings(client: TestClient) -> None:
    text = '// c\n[{"scene":"m","description":"d","x":1,"scripts":[{"text":"a","output":"a.wav",},],},]'
    r = client.post("/batch", content=text)
    assert r.status_code == 202
    assert r.json()["warnings"] == ['m: unknown field "x" (ignored)']


def test_too_large_and_not_utf8(settings: Settings, engine: FakeEngine) -> None:
    s = Settings(**{**settings.__dict__, "max_json_mb": 1})
    c = make_client(s, engine)
    assert c.post("/batch", content=b"[" + b" " * (1024 * 1024 + 10) + b"]").status_code == 413
    assert c.post("/batch", content=b"\xff\xfe[").status_code == 422


def test_low_disk_is_refused(settings: Settings, engine: FakeEngine) -> None:
    s = Settings(**{**settings.__dict__, "min_free_disk_gb": 10**9})
    r = make_client(s, engine).post("/batch", content=batch(scene("m", 1)))
    assert r.status_code == 507
    assert "Not enough disk space" in r.json()["error"]


def test_only_one_active_job_then_cancel(settings: Settings, slow_engine: FakeEngine) -> None:
    c = make_client(settings, slow_engine)
    job_id = c.post("/batch", content=batch(scene("male", 10))).json()["job_id"]
    r = c.post("/batch", content=batch(scene("other", 1)))
    assert r.status_code == 409
    assert r.json()["job_id"] == job_id
    time.sleep(0.12)
    snap = c.post(f"/batch/{job_id}/cancel").json()
    job = wait_job(c, job_id)
    sc = list(scripts_of(job).values())
    cancelled = [s for s in sc if s["error"] == "cancelled"]
    assert cancelled and all(s["status"] == "error" for s in cancelled)
    assert any(s["status"] == "done" for s in sc)
    assert job["progress"] == 100 and snap["counts"]["pending"] == 0
    # Now a new job can start.
    assert c.post("/batch", content=batch(scene("other", 1))).status_code == 202


def test_regenerate_item(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    job_id = c.post("/batch", content=batch(scene("male", 2))).json()["job_id"]
    wait_job(c, job_id)
    r = c.post(f"/batch/{job_id}/item/m_0002.wav")
    assert r.status_code == 202 and r.json()["status"] == "pending"
    job = wait_job(c, job_id)
    sc = scripts_of(job)["m_0002.wav"]
    assert sc["status"] == "done" and sc["attempts"] == 2 and sc["mode"] == "clone_transcript"
    assert c.post(f"/batch/{job_id}/item/nope.wav").status_code == 404
    assert c.post("/batch/nope/item/m_0002.wav").status_code == 404


def test_regenerate_while_pending_is_409(settings: Settings, slow_engine: FakeEngine) -> None:
    c = make_client(settings, slow_engine)
    job_id = c.post("/batch", content=batch(scene("male", 5))).json()["job_id"]
    assert c.post(f"/batch/{job_id}/item/m_0005.wav").status_code == 409
    wait_job(c, job_id)


def test_new_sample_is_used_by_pending_scripts(settings: Settings) -> None:
    gate = threading.Event()

    class Gated(FakeEngine):
        def _generate(self, req: GenerateRequest) -> np.ndarray:
            gate.wait(5)
            return super()._generate(req)

    engine = Gated()
    engine.load()
    c = make_client(settings, engine)
    upload(c, "voice_1", tone_bytes(4))
    job_id = c.post("/batch", content=batch(scene("male", 3, speaker="voice_1"))).json()["job_id"]
    time.sleep(0.1)  # script 1 is running (clone, no transcript)
    upload(c, "voice_1", tone_bytes(5), transcript="hello")  # replaced during the job
    gate.set()
    sc = scripts_of(wait_job(c, job_id))
    assert sc["m_0001.wav"]["mode"] == "clone"
    assert sc["m_0002.wav"]["mode"] == "clone_transcript"


def test_failed_script_does_not_stop_the_job(settings: Settings) -> None:
    class Flaky(FakeEngine):
        def _generate(self, req: GenerateRequest) -> np.ndarray:
            if "2" in req.text:
                raise RuntimeError("CUDA out of memory")
            return super()._generate(req)

    engine = Flaky()
    engine.load()
    c = make_client(settings, engine)
    job = wait_job(c, c.post("/batch", content=batch(scene("male", 3))).json()["job_id"])
    sc = scripts_of(job)
    assert sc["m_0002.wav"]["status"] == "error"
    assert sc["m_0002.wav"]["error"].startswith("GPU out of memory")
    assert sc["m_0003.wav"]["status"] == "done"


def test_sample_in_use_cannot_be_deleted(settings: Settings, slow_engine: FakeEngine) -> None:
    c = make_client(settings, slow_engine)
    upload(c, "voice_1", tone_bytes(4))
    job_id = c.post("/batch", content=batch(scene("male", 6, speaker="voice_1"))).json()["job_id"]
    assert c.delete("/samples/voice_1").status_code == 409
    wait_job(c, job_id)
    assert c.delete("/samples/voice_1").status_code == 200


def test_interactive_tts_goes_before_batch(settings: Settings, slow_engine: FakeEngine) -> None:
    c = make_client(settings, slow_engine)
    job_id = c.post("/batch", content=batch(scene("male", 8))).json()["job_id"]
    time.sleep(0.08)
    task_id = c.post("/tts", json={"text": "INTERACTIVE"}).json()["task_id"]
    while c.get(f"/tts/tasks/{task_id}").json()["status"] != "done":
        time.sleep(0.01)
    texts = [r.text for r in slow_engine.calls]
    pos = texts.index("INTERACTIVE")
    assert pos < len(texts)  # done before the job finished
    assert c.get(f"/batch/{job_id}").json()["status"] != "finished"
    wait_job(c, job_id)


def test_current_and_unknown(client: TestClient) -> None:
    r = client.get("/batch/current")
    assert r.status_code == 200 and r.json() is None
    job_id = client.post("/batch", content=batch(scene("m", 1))).json()["job_id"]
    assert client.get("/batch/current").json()["job_id"] == job_id
    assert client.get("/batch/nope").status_code == 404
    assert client.post("/batch/nope/cancel").status_code == 404


def test_batch_needs_login(anon: TestClient) -> None:
    assert anon.post("/batch", content="[]").status_code == 401
    assert anon.get("/batch/current").status_code == 401


def test_job_id_format(client: TestClient, settings: Settings) -> None:
    job_id = client.post("/batch", content=batch(scene("m", 1))).json()["job_id"]
    date, hm, rnd = job_id.split("-")
    assert len(date) == 8 and len(hm) == 4 and len(rnd) == 4
    assert Path(settings.output_dir / job_id).is_dir()


def test_old_format_is_refused(client: TestClient) -> None:
    old = '[{"speaker":"male","sample":"voice_1","scripts":[{"text":"a","output":"a.wav"}]}]'
    r = client.post("/batch", content=old)
    assert r.status_code == 422
    assert r.json()["details"] == ['male: old format: rename "speaker" to "scene" and "sample" to "speaker"']
