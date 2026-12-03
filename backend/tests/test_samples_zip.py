from __future__ import annotations

import io
import json
import zipfile

from fastapi.testclient import TestClient

from backend.config import Settings

from .test_samples import KHMER, tone_bytes, upload


def import_zip(c: TestClient, data: bytes, replace: bool = False):  # type: ignore[no-untyped-def]
    return c.post(
        "/samples/import",
        data={"replace": "true" if replace else "false"},
        files={"file": ("samples.zip", data, "application/zip")},
    )


def make_zip(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


def test_export_then_import_into_an_empty_session(client: TestClient, settings: Settings) -> None:
    upload(client, "voice_1", tone_bytes(4), transcript=KHMER)
    upload(client, "សុខា", tone_bytes(5))
    r = client.get("/samples/export")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    assert "khmervox_samples_" in r.headers["content-disposition"]
    zf = zipfile.ZipFile(io.BytesIO(r.content))
    names = sorted(zf.namelist())
    assert names == ["samples.json", "voice_1.json", "voice_1.txt", "voice_1.wav", "សុខា.json", "សុខា.wav"]
    assert zf.read("voice_1.txt").decode("utf-8") == KHMER
    listing = json.loads(zf.read("samples.json"))
    assert [s["id"] for s in listing] == ["voice_1", "សុខា"]

    # "New Colab session": delete everything, then import the ZIP.
    for sid in ("voice_1", "សុខា"):
        assert client.delete(f"/samples/{sid}").status_code == 200
    rep = import_zip(client, r.content).json()
    assert rep == {"imported": ["voice_1", "សុខា"], "skipped": [], "failed": []}
    after = {s["id"]: s for s in client.get("/samples").json()["samples"]}
    assert after["voice_1"]["transcript"] == KHMER
    assert after["សុខា"]["transcript"] is None


def test_import_skips_existing_unless_replace(client: TestClient) -> None:
    upload(client, "voice_1", tone_bytes(4), transcript="old")
    data = make_zip({"voice_1.wav": tone_bytes(6), "voice_1.txt": b"new", "voice_2.wav": tone_bytes(3)})
    rep = import_zip(client, data).json()
    assert rep["imported"] == ["voice_2"]
    assert rep["skipped"] == [{"id": "voice_1", "reason": "already exists"}]
    rep = import_zip(client, data, replace=True).json()
    assert rep["imported"] == ["voice_1", "voice_2"]
    s1 = next(s for s in client.get("/samples").json()["samples"] if s["id"] == "voice_1")
    assert s1["transcript"] == "new"


def test_import_from_a_folder_and_keeps_source(client: TestClient) -> None:
    data = make_zip(
        {
            "khmervox_samples/auto_ផ្សារ.wav": tone_bytes(4),
            "khmervox_samples/auto_ផ្សារ.json": json.dumps({"source": "auto"}).encode(),
        }
    )
    assert import_zip(client, data).json()["imported"] == ["auto_ផ្សារ"]
    assert client.get("/samples").json()["samples"][0]["source"] == "auto"


def test_import_reports_bad_files(client: TestClient) -> None:
    data = make_zip(
        {
            "good.wav": tone_bytes(4),
            "broken.wav": b"not audio",
            "bad name.wav": tone_bytes(4),
            "../evil.wav": tone_bytes(4),
            "a/b/deep.wav": tone_bytes(4),
            "notes.md": b"hi",
        }
    )
    rep = import_zip(client, data).json()
    assert rep["imported"] == ["good"]
    assert {f["id"] for f in rep["failed"]} == {"broken", "bad name"}
    ids = [s["id"] for s in client.get("/samples").json()["samples"]]
    assert ids == ["good"]  # nothing from outside or deeper folders


def test_import_errors(client: TestClient) -> None:
    r = import_zip(client, b"not a zip")
    assert r.status_code == 422 and r.json()["error"] == "This is not a ZIP file."
    r = import_zip(client, make_zip({"readme.txt": b"x"}))
    assert r.status_code == 422 and "No .wav" in r.json()["error"]


def test_export_empty_is_409(client: TestClient) -> None:
    assert client.get("/samples/export").status_code == 409


def test_export_import_need_login(anon: TestClient) -> None:
    assert anon.get("/samples/export").status_code == 401
    assert import_zip(anon, b"x").status_code == 401
