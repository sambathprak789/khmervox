from __future__ import annotations

import io
import threading
import time

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.tts_engine import (
    FakeEngine,
    GenerateRequest,
    GpuScheduler,
    VoxCPMEngine,
    design_text,
    write_wav,
)

from .conftest import TEST_KEY

KHMER = "សួស្ដី ខ្ញុំឈ្មោះ មករា"


def signed_in(settings: Settings, engine) -> TestClient:  # type: ignore[no-untyped-def]
    c = TestClient(create_app(settings, engine), base_url="https://testserver")
    c.get(f"/?key={TEST_KEY}")
    return c


def test_tts_returns_16bit_mono_wav(client: TestClient, settings: Settings) -> None:
    r = client.post("/tts", json={"text": KHMER})
    assert r.status_code == 200
    assert r.headers["content-type"] == "audio/wav"
    assert 'filename="tts_' in r.headers["content-disposition"]
    info = sf.info(io.BytesIO(r.content))
    assert info.samplerate == 48000
    assert info.channels == 1
    assert info.subtype == "PCM_16"
    assert float(r.headers["x-duration-sec"]) == pytest.approx(info.duration, abs=0.01)
    saved = list((settings.output_dir / "_single").glob("tts_*.wav"))
    assert len(saved) == 1
    assert not list((settings.output_dir / "_single").glob("*.part"))


def test_tts_sends_trimmed_khmer_text_to_engine(settings: Settings, engine: FakeEngine) -> None:
    c = signed_in(settings, engine)
    assert c.post("/tts", json={"text": f"  {KHMER}\n"}).status_code == 200
    assert engine.calls[-1] == GenerateRequest(text=KHMER)


def test_tts_files_never_overwrite(client: TestClient, settings: Settings) -> None:
    for _ in range(3):
        assert client.post("/tts", json={"text": "hello"}).status_code == 200
    assert len(list((settings.output_dir / "_single").glob("tts_*.wav"))) == 3


@pytest.mark.parametrize("text", ["", "   \n "])
def test_tts_rejects_empty_text(client: TestClient, text: str) -> None:
    r = client.post("/tts", json={"text": text})
    assert r.status_code == 422
    assert r.json() == {"error": "text is empty", "details": []}


def test_tts_rejects_long_text(client: TestClient) -> None:
    r = client.post("/tts", json={"text": "ក" * 1001})
    assert r.status_code == 422
    assert "too long (1001 characters, max 1000)" in r.json()["error"]
    assert client.post("/tts", json={"text": "ក" * 1000}).status_code == 200


def test_tts_bad_body(client: TestClient) -> None:
    r = client.post("/tts", json={"nope": 1})
    assert r.status_code == 422
    assert r.json()["error"] == "Invalid request"
    assert r.json()["details"]


def test_tts_while_model_loading_is_503(settings: Settings) -> None:
    c = signed_in(settings, FakeEngine())  # not loaded
    r = c.post("/tts", json={"text": "hello"})
    assert r.status_code == 503
    assert "still loading" in r.json()["error"]


def test_tts_needs_login(anon: TestClient) -> None:
    assert anon.post("/tts", json={"text": "hello"}).status_code == 401


class OomEngine(FakeEngine):
    def _generate(self, req: GenerateRequest) -> np.ndarray:
        raise RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB")


def test_tts_out_of_memory_is_clear_500(settings: Settings) -> None:
    engine = OomEngine()
    engine.load()
    r = signed_in(settings, engine).post("/tts", json={"text": "hello"})
    assert r.status_code == 500
    assert r.json()["error"].startswith("GPU out of memory")
    assert not engine.gpu.busy  # the lock is released after a failure


def test_health_has_limits(client: TestClient) -> None:
    limits = client.get("/health").json()["limits"]
    assert limits == {"max_text_chars": 1000, "max_upload_mb": 20, "max_json_mb": 5, "max_scripts": 5000}


# ----- engine helpers -----


def test_generate_request_prompt_pair_rule() -> None:
    with pytest.raises(ValueError):
        GenerateRequest(text="x", prompt_wav_path="a.wav")
    with pytest.raises(ValueError):
        GenerateRequest(text=" ")
    GenerateRequest(text="x", reference_wav_path="a.wav", prompt_wav_path="a.wav", prompt_text="t")


def test_design_text() -> None:
    assert design_text("សម្លេងបុរស អាយុ ២៥ ឆ្នាំ", "សួស្ដី") == "(សម្លេងបុរស អាយុ ២៥ ឆ្នាំ)សួស្ដី"
    assert design_text("  ", "hi") == "hi"
    assert design_text("a (b) c", "hi") == "(a b c)hi"


def test_write_wav_clips_and_reports_duration(tmp_path) -> None:  # type: ignore[no-untyped-def]
    p = tmp_path / "x" / "a.wav"
    d = write_wav(p, np.array([2.0, -2.0, 0.0, np.nan] * 12000, dtype=np.float32), 48000)
    assert d == 1.0
    data, sr = sf.read(p)
    assert sr == 48000 and data.max() <= 1.0 and data.min() >= -1.0


def test_voxcpm_engine_passes_official_arguments() -> None:
    class Model:
        class tts_model:  # noqa: N801
            sample_rate = 48000

        def __init__(self) -> None:
            self.kwargs: dict = {}

        def generate(self, **kwargs):  # type: ignore[no-untyped-def]
            self.kwargs = kwargs
            return np.zeros(4800, dtype=np.float32)

    engine = VoxCPMEngine("openbmb/VoxCPM2", cfg_value=2.5, inference_timesteps=12)
    old = VoxCPMEngine("openbmb/VoxCPM2")
    old.model, old.status = Model(), "ok"
    assert engine.adopt_model_from(old)
    engine.generate(GenerateRequest(text="hi", reference_wav_path="r.wav"))
    assert old.model.kwargs == {
        "text": "hi",
        "reference_wav_path": "r.wav",
        "prompt_wav_path": None,
        "prompt_text": None,
        "cfg_value": 2.5,
        "inference_timesteps": 12,
    }


def test_adopt_model_needs_loaded_same_model() -> None:
    engine = VoxCPMEngine("openbmb/VoxCPM2")
    assert not engine.adopt_model_from(FakeEngine())
    other = VoxCPMEngine("other/model")
    other.model, other.status = object(), "ok"
    assert not engine.adopt_model_from(other)


# ----- GPU lock -----


def test_gpu_lock_runs_one_at_a_time() -> None:
    engine = FakeEngine(delay_sec=0.05)
    engine.load()
    running = []
    peak = [0]
    lock = threading.Lock()

    orig = engine._generate

    def tracked(req: GenerateRequest) -> np.ndarray:
        with lock:
            running.append(1)
            peak[0] = max(peak[0], len(running))
        try:
            return orig(req)
        finally:
            with lock:
                running.pop()

    engine._generate = tracked  # type: ignore[method-assign]
    threads = [threading.Thread(target=engine.generate, args=(GenerateRequest(text="a"),)) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert peak[0] == 1


def test_interactive_goes_before_waiting_batch() -> None:
    sched = GpuScheduler()
    order: list[str] = []
    first_holding = threading.Event()
    release_first = threading.Event()

    def holder() -> None:
        with sched.acquire("batch"):
            first_holding.set()
            release_first.wait(2)

    def worker(name: str, prio) -> None:  # type: ignore[no-untyped-def]
        with sched.acquire(prio):
            order.append(name)

    t0 = threading.Thread(target=holder)
    t0.start()
    first_holding.wait(2)
    tb = threading.Thread(target=worker, args=("batch", "batch"))
    tb.start()
    time.sleep(0.05)  # the batch caller is now waiting
    ti = threading.Thread(target=worker, args=("interactive", "interactive"))
    ti.start()
    time.sleep(0.05)
    release_first.set()
    for t in (t0, tb, ti):
        t.join(2)
    assert order == ["interactive", "batch"]
