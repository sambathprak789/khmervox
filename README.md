# KhmerVox

Khmer text-to-speech web app. A Google Colab notebook runs **VoxCPM2** on the GPU, serves a FastAPI backend **and** the React web app on one public link (Cloudflare Quick Tunnel).

> Status: **Milestone 3 (Clone voice + samples)**. Text → Speech, voice cloning, and saved reference voices work. Batch JSON arrives in Milestones 4–6.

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
backend/                        FastAPI app (main.py, auth.py, config.py, tts_engine.py) + tests/
frontend/                       React + Vite + TypeScript (src/api, components, tabs, lib, styles)
```

The full spec is kept in the "Application Engineer" Claude project (`khmervox-spec.md`).
