# KhmerVox

Khmer text-to-speech web app. A Google Colab notebook runs **VoxCPM2** on the GPU, serves a FastAPI backend **and** the React web app on one public link (Cloudflare Quick Tunnel).

> Status: **Milestone 5 (batch generation)**. Text → Speech, voice cloning, samples, batch validation and batch generation work. Per-file download, players in the table and the ZIP arrive in Milestone 6.

## Run on Colab

1. Open [`notebook/khmervox_colab.ipynb`](notebook/khmervox_colab.ipynb) in Google Colab
   (*File → Open notebook → GitHub*, paste `sambathprak789/khmervox`).
2. *Runtime → Change runtime type →* **T4 GPU**.
3. Optional secrets (🔑 in the left sidebar, then allow notebook access):
   - `KHMERVOX_KEY`: a fixed access key. Without it, every run makes a new random key.
   - `HF_TOKEN`: a Hugging Face token, for a faster model download.
4. *Runtime → Run all*. The first run installs packages, builds the web app and downloads the model (a few minutes).
5. Click **Open KhmerVox** in the output of the last cell. The header shows **● Ready (T4)** when the model is loaded.

To test another branch, set `BRANCH = "dev"` (or the branch name) in cell 1, then *Run all*.

### Access key

The link looks like `https://<random>.trycloudflare.com/?key=<key>`. Opening it stores a session cookie and removes the key from the address bar. Anyone with the link can use your GPU, so:

- Don't share the link or screenshots of it.
- **Before sharing or saving the notebook, use *Edit → Clear all outputs*.** Colab saves cell outputs (including the link) in the `.ipynb` file.
- 10 wrong keys within 10 minutes block that IP for 10 minutes.

### Text → Speech

Type text (max 1,000 characters), press **Generate** (or Ctrl+Enter), then play or **Download** the WAV (mono, 16-bit, 48 kHz). Every clip is also saved on Colab as `/content/outputs/_single/tts_<date>-<time>.wav`.

- **Voice description** (optional), e.g. `សម្លេងបុរស អាយុ ២៥-៣០ ឆ្នាំ`: VoxCPM2 voice design. Results can still vary a little between runs.
- **Seed** (default `42`): the same seed and input give (nearly) the same voice. 🎲 picks a new one; empty means random each time. The browser remembers both.
- The page asks the server for the result every 1.5 s, so long texts are not cut off by the tunnel's 100-second request limit.

**Save as sample…** under a clip keeps it as a reference voice (e.g. `voice_1`, with the text as its transcript). A seed only repeats the voice for the *same* text; to keep one voice across different sentences, save a clip you like as a sample and clone it.

### Clone voice

Type the text, then pick the reference voice: a **saved sample** (e.g. `voice_1`) or **upload a file** (WAV, MP3, M4A, OGG, FLAC, WEBM, up to 20 MB; 3–30 s of clear speech works best). Uploaded files are converted to mono 16 kHz with ffmpeg and used once. Add the **exact transcript** of the reference for the closest match; without it, only the timbre is copied. Results are saved as `/content/outputs/_single/clone_<date>-<time>.wav` and can be saved as samples too.

Saved samples live in `/content/samples/<id>.wav` (+ `<id>.txt` transcript). Saving the same id again replaces it. **🗑 Delete** (next to the selected sample) removes it after a confirmation step; clips already generated from it are kept. A sample used by a running batch job cannot be deleted until the job ends.

A reference in another language (e.g. Chinese) still copies the timbre, but the Khmer can take on that language's intonation. A Khmer reference sounds most natural. Tip: generate one long Khmer clip from the foreign reference, **Save as sample**, then clone from that Khmer clip.

### Batch JSON

Paste or upload the batch (see [`examples/batch.example.jsonc`](examples/batch.example.jsonc), or press **Load example**), then **Validate**:

```jsonc
[
  {
    "speaker": "male",                         // folder name in the ZIP: letters, digits, _ or -
    "description": "សម្លេងបុរស អាយុ ២៥-៣០ ឆ្នាំ", // used when the sample has no uploaded audio
    "sample": "voice_1",                       // id of an uploaded reference voice
    "seed": 42,                                // optional
    "scripts": [
      { "text": "សួស្ដី ខ្ញុំឈ្មោះ មករា", "output": "m_0001.wav" }
    ]
  }
]
```

Rules: `//` and `/* */` comments and trailing commas are allowed; every script needs `text` (max 1,000 characters) and `output` (a `.wav` file name, unique in the whole batch, letters, digits, `_ - .` only); a speaker needs a sample with uploaded audio or a `description`. Every problem is listed at once. Speaker names and outputs are compared without case (`m_01.wav` and `M_01.WAV` clash), because they become file names.

The **Samples** panel has one row per sample id with its status: ✅ uploaded, ⚠️ will use the description, or ❌ missing. Upload, replace, play or delete a sample there; the batch is checked again right away.

**Generate all** sends the batch to Colab (it is validated again there) and starts a job. Scripts run one at a time on the GPU, in JSON order; the page polls every 1.5 s and shows a progress bar, counts per speaker, and each row's status (`pending → running → done / error`) and voice mode. Only one job runs at a time; **Cancel job** stops the scripts that have not started. **Generate** on a finished row makes it again. Reloading the page picks the job up again.

How each speaker gets its voice, checked again before every script:

- sample audio **with** transcript → cloned with the transcript (closest match)
- sample audio without transcript → timbre cloned
- no audio, but a `description` → the **first** script is designed from the description (+ seed, default 42) and saved as that speaker's sample (its `"sample"` id, or `auto_<speaker>`), with its text as transcript; the other scripts clone it, so the speaker keeps one voice. Don't like it? Delete or replace the sample, then **Generate** the rows again.

Uploading a sample while a job runs affects the scripts that have not started. A sample used by a running job can't be deleted. Files: `/content/outputs/<job_id>/<speaker>/<output>`, plus `job.json` with every script's status.

Speed on a T4 is roughly 0.15–0.2 s per character: 1,000 scripts of 50 characters take about 3 hours. Keep the Colab tab open; free Colab can disconnect long sessions.

If the header shows **⚠️ Running on CPU — very slow**, Colab did not attach a GPU: *Runtime → Disconnect and delete runtime*, check *Change runtime type → T4 GPU*, then *Run all*. Check with `!nvidia-smi`.

### Files are temporary

Everything is stored in `/content` (`/content/outputs`, `/content/samples`, `/content/khmervox.log`) and is **deleted when the Colab runtime stops**. Download your results.

### Voice consent

Only upload voice samples from people who agreed to have their voice cloned.

## Develop

```bash
# Backend (Python 3.10+)
python -m venv .venv && . .venv/bin/activate
pip install -r backend/requirements-dev.txt
pytest
ruff check . && ruff format --check .

# Frontend (Node 22)
cd frontend
npm ci
npm run lint && npm run format:check && npm test
npm run build
```

Run the whole app on your computer without a GPU (fake engine, no speech):

```bash
cd frontend && npm run build && cd ..
python -m backend   # prints http://127.0.0.1:8000/?key=...
```

## Layout

```
notebook/khmervox_colab.ipynb   Colab entry point: config, install, build, run, link
backend/                        FastAPI app (main.py, auth.py, config.py, tts_engine.py, tasks.py,
                                samples.py, validation.py, jobs.py) + tests/
tests/validation_cases.json     batch validation cases shared by pytest and Vitest
examples/batch.example.jsonc    example batch
frontend/                       React + Vite + TypeScript (src/api, components, tabs, lib, styles)
```

The full spec is kept in the "Application Engineer" Claude project (`khmervox-spec.md`).
