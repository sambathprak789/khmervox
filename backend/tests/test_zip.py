from __future__ import annotations

import io
import json
import zipfile

import soundfile as sf
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.tts_engine import FakeEngine
from backend.zipper import stream_zip

from .test_jobs import batch, make_client, scene, wait_job
from .test_samples import tone_bytes, upload


def test_zip_has_scene_folders_and_utf8_manifest(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    upload(c, "voice_1", tone_bytes(4), transcript="សួស្ដី")
    body = batch(scene("male", 2, speaker="voice_1"), scene("female", 1))
    job_id = c.post("/batch", content=body).json()["job_id"]
    wait_job(c, job_id)
    r = c.get(f"/batch/{job_id}/zip")
    assert r.status_code == 200
    assert r.headers["content-type"] == "application/zip"
    assert f'filename="khmervox_{job_id}.zip"' in r.headers["content-disposition"]
    zf = zipfile.ZipFile(io.BytesIO(r.content))
    assert zf.testzip() is None
    assert sorted(zf.namelist()) == [
        "female/f_0001.wav",
        "male/m_0001.wav",
        "male/m_0002.wav",
        "manifest.json",
    ]
    info = sf.info(io.BytesIO(zf.read("male/m_0001.wav")))
    assert (info.samplerate, info.subtype) == (48000, "PCM_16")
    raw = zf.read("manifest.json").decode("utf-8")
    assert "សួស្ដី 1" in raw  # UTF-8, not \\u escapes
    manifest = json.loads(raw)
    assert manifest[0] == {
        "output": "m_0001.wav",
        "scene": "male",
        "speaker": "voice_1",
        "text": "សួស្ដី 1",
        "mode": "clone_transcript",
        "duration_sec": manifest[0]["duration_sec"],
    }
    assert manifest[0]["duration_sec"] > 0
    assert [(m["output"], m["speaker"], m["mode"]) for m in manifest[1:]] == [
        ("m_0002.wav", "voice_1", "clone_transcript"),
        ("f_0001.wav", "auto_female", "design"),
    ]


def test_zip_only_has_done_files(settings: Settings) -> None:
    class Flaky(FakeEngine):
        def _generate(self, req):  # type: ignore[no-untyped-def]
            if "2" in req.text:
                raise RuntimeError("boom")
            return super()._generate(req)

    engine = Flaky()
    engine.load()
    c = make_client(settings, engine)
    job_id = c.post("/batch", content=batch(scene("male", 3))).json()["job_id"]
    wait_job(c, job_id)
    zf = zipfile.ZipFile(io.BytesIO(c.get(f"/batch/{job_id}/zip").content))
    assert sorted(zf.namelist()) == ["male/m_0001.wav", "male/m_0003.wav", "manifest.json"]
    assert [m["output"] for m in json.loads(zf.read("manifest.json"))] == ["m_0001.wav", "m_0003.wav"]


def test_zip_errors(client: TestClient) -> None:
    assert client.get("/batch/nope/zip").status_code == 404


def test_zip_with_nothing_done_is_409(settings: Settings) -> None:
    class Broken(FakeEngine):
        def _generate(self, req):  # type: ignore[no-untyped-def]
            raise RuntimeError("boom")

    engine = Broken()
    engine.load()
    c = make_client(settings, engine)
    job_id = c.post("/batch", content=batch(scene("male", 1))).json()["job_id"]
    wait_job(c, job_id)
    r = c.get(f"/batch/{job_id}/zip")
    assert r.status_code == 409 and r.json()["error"] == "No finished files yet."


def test_files_endpoint(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    job_id = c.post("/batch", content=batch(scene("male", 1))).json()["job_id"]
    wait_job(c, job_id)
    r = c.get(f"/files/{job_id}/m_0001.wav")
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    assert 'filename="m_0001.wav"' in r.headers["content-disposition"]
    assert c.get(f"/files/{job_id}/nope.wav").status_code == 404
    assert c.get("/files/nope/m_0001.wav").status_code == 404
    assert c.get(f"/files/{job_id}/..%2Fjob.json").status_code == 404


def test_files_need_login(anon: TestClient) -> None:
    assert anon.get("/files/a/b.wav").status_code == 401
    assert anon.get("/batch/a/zip").status_code == 401


def test_stream_zip_large_file_in_chunks(tmp_path) -> None:  # type: ignore[no-untyped-def]
    p = tmp_path / "a.wav"
    p.write_bytes(b"x" * (3 * (1 << 20) + 5))
    chunks = list(stream_zip([(p, "s/a.wav", {"output": "a.wav"})]))
    assert len(chunks) >= 3  # bytes leave while the ZIP is being written
    zf = zipfile.ZipFile(io.BytesIO(b"".join(chunks)))
    assert zf.read("s/a.wav") == p.read_bytes()


def test_same_scene_several_speakers_one_folder(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    upload(c, "voice_1", tone_bytes(4), transcript="សួស្ដី")
    body = json.dumps(
        [
            {"scene": "market", "description": "man", "scripts": [{"text": "a 1", "output": "mk_1.wav"}]},
            {"scene": "market", "speaker": "voice_1", "scripts": [{"text": "b 2", "output": "mk_2.wav"}]},
            {"scene": "market", "description": "woman", "scripts": [{"text": "c 3", "output": "mk_3.wav"}]},
        ]
    )
    job_id = c.post("/batch", content=body).json()["job_id"]
    job = wait_job(c, job_id)
    assert [s["speaker_id"] for s in job["scenes"]] == ["auto_market", "voice_1", "auto_market_2"]
    zf = zipfile.ZipFile(io.BytesIO(c.get(f"/batch/{job_id}/zip").content))
    assert sorted(zf.namelist()) == ["manifest.json", "market/mk_1.wav", "market/mk_2.wav", "market/mk_3.wav"]
    manifest = json.loads(zf.read("manifest.json"))
    assert [(m["scene"], m["speaker"], m["mode"]) for m in manifest] == [
        ("market", "auto_market", "design"),
        ("market", "voice_1", "clone_transcript"),
        ("market", "auto_market_2", "design"),
    ]
    # Each description got its own designed voice.
    ids = {s["id"] for s in c.get("/samples").json()["samples"]}
    assert {"auto_market", "auto_market_2", "voice_1"} <= ids


def test_khmer_scene_speaker_output(settings: Settings, engine: FakeEngine) -> None:
    c = make_client(settings, engine)
    upload(c, "សុខា", tone_bytes(4), transcript="សួស្ដី")
    body = json.dumps(
        [{"scene": "ផ្សារ", "speaker": "សុខា", "scripts": [{"text": "សួស្ដី", "output": "ផ្សារ_០០០១.wav"}]}],
        ensure_ascii=False,
    )
    job_id = c.post("/batch", content=body.encode("utf-8")).json()["job_id"]
    job = wait_job(c, job_id)
    assert job["scenes"][0]["scripts"][0]["status"] == "done"
    assert (settings.output_dir / job_id / "ផ្សារ" / "ផ្សារ_០០០១.wav").is_file()
    r = c.get(f"/files/{job_id}/ផ្សារ_០០០១.wav")
    assert r.status_code == 200
    assert "filename*=utf-8''" in r.headers["content-disposition"].lower()
    zf = zipfile.ZipFile(io.BytesIO(c.get(f"/batch/{job_id}/zip").content))
    assert "ផ្សារ/ផ្សារ_០០០១.wav" in zf.namelist()
    info = zf.getinfo("ផ្សារ/ផ្សារ_០០០១.wav")
    assert info.flag_bits & 0x800  # UTF-8 file name flag, so Windows/macOS show Khmer
    manifest = json.loads(zf.read("manifest.json"))
    assert manifest[0]["scene"] == "ផ្សារ" and manifest[0]["speaker"] == "សុខា"
    assert c.post(f"/batch/{job_id}/item/ផ្សារ_០០០១.wav").status_code == 202
    wait_job(c, job_id)
