# KhmerVox

Khmer text-to-speech web app for building voice datasets. A Google Colab notebook runs **VoxCPM2** on the GPU and serves a FastAPI backend **and** the React web app on one public link (Cloudflare Quick Tunnel). Paste one batch JSON, press **Generate all**, download a ZIP with one folder per scene and a `manifest.json`.

Three tabs:

- **Text → Speech**: text (+ optional voice description and seed) → WAV
- **Clone voice**: text + a reference voice (saved sample or uploaded file, optional transcript) → WAV
- **Batch JSON**: validate a batch, manage its speakers (voices), generate every script, download files or a ZIP

## Quick start (Colab)

1. Open [`notebook/khmervox_colab.ipynb`](notebook/khmervox_colab.ipynb) in Google Colab
   (*File → Open notebook → GitHub*, paste `sambathprak789/khmervox`).
2. *Runtime → Change runtime type →* **T4 GPU**.
3. Optional secrets (🔑 in the left sidebar, then allow notebook access):
   - `KHMERVOX_KEY`: a fixed access key. Without it, every run makes a new random key.
   - `HF_TOKEN`: a Hugging Face token, for a faster model download.
4. *Runtime → Run all*. The first run installs packages, builds the web app and downloads the model (a few minutes).
5. Click **Open KhmerVox** in the output of **cell 7**. The header shows **● Ready (T4)** when the model is loaded.

Notebook cells: 1 config · 2 GPU check · 3 get the code · 4 Python packages · 5 Node.js + build · 6 cloudflared · 7 start + link · 8 *(optional)* smoke test · 9 *(optional)* log.

- **Smoke test (cell 8)** makes one Khmer clip per voice mode (design → clone → clone + transcript) and plays them in the notebook, to check the model without the web app.
- **Other branch**: set `BRANCH = "m6-downloads"` (for example) in cell 1, then *Run all*. In a running session, run cells 3, 5 and 7 again: the loaded model is kept.
- **Settings** (cell 1): `CFG_VALUE` (2.0), `INFERENCE_TIMESTEPS` (10), limits (`MAX_SCRIPTS` 5000, `MAX_TEXT_CHARS` 1000, `MAX_UPLOAD_MB` 20, `MAX_JSON_MB` 5, `MIN_FREE_DISK_GB` 1).

If the header shows **⚠️ Running on CPU — very slow**, Colab did not attach a GPU: *Runtime → Disconnect and delete runtime*, check *Change runtime type → T4 GPU*, then *Run all*. Check with `!nvidia-smi`.

## Access key and safety

The link looks like `https://<random>.trycloudflare.com/?key=<key>`. Opening it stores a session cookie (HttpOnly, Secure, SameSite=Strict) and removes the key from the address bar. Anyone with the link can use your GPU, so:

- Don't share the link or screenshots of it.
- **Before sharing or saving the notebook, use *Edit → Clear all outputs*.** Colab saves cell outputs (including the link) in the `.ipynb` file.
- 10 wrong keys within 10 minutes block that IP for 10 minutes.

**Voice consent:** only upload voice samples from people who agreed to have their voice cloned.

**Files are temporary:** everything is stored in `/content` (`outputs/`, `samples/`, `khmervox.log`) and is **deleted when the Colab runtime stops**. The Batch tab warns you while finished files are not in a downloaded ZIP, and the browser asks before you close the tab.

**Remembered in this browser:** each tab keeps its state when you switch tabs, and after a page reload: Text → Speech (text, description, seed, last clip), Clone voice (text, reference choice, transcript, last clip; an uploaded file must be picked again), Batch JSON (the JSON up to 1 MB and whether it was validated; the job itself always comes back from Colab). The last clips are fetched from Colab again, so they are gone once the runtime restarts. Each tab has a **Clear** button.

## Text → Speech

Type text (max 1,000 characters), press **Generate** (or Ctrl+Enter), then play or **Download** the WAV (mono, 16-bit, 48 kHz). Every clip is also saved on Colab as `/content/outputs/_single/tts_<date>-<time>.wav`.

- **Voice description** (optional), e.g. `សម្លេងបុរស អាយុ ២៥-៣០ ឆ្នាំ`: VoxCPM2 voice design. Results can still vary a little between runs.
- **Seed** (default `42`): the same seed and the same text give (nearly) the same voice. 🎲 picks a new one; empty means random each time. The browser remembers both.
- The page asks the server for the result every 1.5 s, so long texts are not cut off by the tunnel's 100-second request limit.

**Save as sample…** under a clip keeps it as a reference voice (e.g. `voice_1`, with the text as its transcript). A seed only repeats the voice for the *same* text; to keep one voice across different sentences, save a clip you like as a sample and clone it.

## Clone voice

Type the text, then pick the reference voice: a **saved sample** (e.g. `voice_1`) or **upload a file** (WAV, MP3, M4A, OGG, FLAC, WEBM, up to 20 MB; 3–30 s of clear speech works best). Uploaded files are converted to mono 16 kHz with ffmpeg and used once. Add the **exact transcript** of the reference for the closest match; without it, only the timbre is copied. Results are saved as `/content/outputs/_single/clone_<date>-<time>.wav` and can be saved as samples too.

Saved samples live in `/content/samples/<id>.wav` (+ `<id>.txt` transcript). Saving the same id again replaces it. **🗑 Delete** removes a sample after a confirmation step; clips already generated from it are kept. A sample used by a running batch job cannot be deleted until the job ends.

**Keep your samples between Colab sessions:** **⬇ Export samples** (Clone voice tab, or the Speakers panel in Batch) downloads every saved sample as `khmervox_samples_<date>.zip` (`<id>.wav`, `<id>.txt` transcript, `<id>.json`, and `samples.json`). In a new session, **⬆ Import samples…** and choose that ZIP (max 200 MB). Each file is checked again; the result says what was imported, skipped and failed. Ids that already exist are skipped unless you tick **Replace samples with the same id**. A ZIP of your own `<id>.wav` (+ `<id>.txt`) files works too, also inside one folder.

A reference in another language (e.g. Chinese) still copies the timbre, but the Khmer can take on that language's intonation. A Khmer reference sounds most natural. Tip: generate one long Khmer clip from the foreign reference, **Save as sample**, then clone from that Khmer clip.

## Script → JSON

Turns a screenplay into a batch, so you don't write the JSON by hand. Paste text like:

```text
ឈុតទី ៥៖ ក្រពើក្បត់គុណ
ទីកន្លែង៖ មាត់ទន្លេ ពេលរសៀល
រូបភាព៖ ក្រពើខាំជើងតាមាស។
តាមាស (ស្រែក)៖ «អូយ! ឯងធ្វើអីហ្នឹង?»
ក្រពើ (សើចក្នុងបំពង់ក)៖
«ហឹ ហឹ ហឹ... ខ្ញុំឃ្លានណាស់ លោកពូ។»
```

- `ឈុតទី N៖ title` (or `Scene N: title`) starts a scene; its folder is `ឈុតទីN` (no space).
  Text before the first heading is scene 1; a repeated heading joins the same scene.
- `Name (direction)៖ «words»` is a line of dialogue. Only the words inside `« »` (or `“ ”`, `" "`)
  are read; the words may start on the next line and run over several lines until `»`.
  Directions in `( )`, also inside the words, are not read: they become `//` comments.
  A name with a space becomes `_` (`ក្មេង ប្រុស` → `ក្មេង_ប្រុស`).
- A `«…»` paragraph with no name in front belongs to the last speaker and becomes its own file
  (a new turn starts after a scene heading, a label line or an action line).
- Labels such as `ទីកន្លែង`, `រូបភាព`, `សំឡេង` are not characters (the list can be edited).
  With **Narrator** on, `រូបភាព` lines and lines without a speaker are read by `អ្នកនិទាន`.
- Files are numbered in story order per scene: `s05_0001.wav`, `s05_0002.wav`, … (prefix editable),
  so sorting by name plays the scene in order.
- **Voices**: one row per character, used in every scene. A saved sample with the character's name
  is cloned; otherwise its description designs the voice once and saves it as that sample.
- **Open in Batch JSON →** puts the JSON in the Batch tab and validates it; or Copy / Download.
  The screenplay, options and voices are kept in this browser.

## Batch JSON

### 1. Write the batch

```jsonc
[
  {
    "scene": "male",                           // folder name in the ZIP (Latin or Khmer, e.g. "ផ្សារ")
    "description": "សម្លេងបុរស អាយុ ២៥-៣០ ឆ្នាំ", // used when the speaker has no uploaded audio
    "speaker": "voice_1",                      // the voice: id of a saved sample (reference voice)
    "seed": 42,                                // optional, for voice design
    "scripts": [
      { "text": "សួស្ដី ខ្ញុំឈ្មោះ មករា", "output": "m_0001.wav" },
      { "text": "តើអ្នកសុខសប្បាយទេ?", "output": "m_0002.wav" }
    ]
  }
]
```

See [`examples/batch.example.jsonc`](examples/batch.example.jsonc) (or press **Load example**). Rules:

- `//` and `/* */` comments and trailing commas are allowed.
- Every script needs `text` (max 1,000 characters) and `output`: a `.wav` file name, unique in the whole batch (no folders, no `..`).
- **Names** (`scene`, `speaker`, `output`) may use Latin or **Khmer** letters (consonants, vowel signs, coeng), digits (`0–9`, `០–៩`), `_` and `-` (and `.` in `output`), e.g. `"scene": "ផ្សារ"`, `"speaker": "សុខា"`, `"output": "ផ្សារ_០០០១.wav"`. Not allowed: spaces, Khmer punctuation (`។ ៕ ៖ ៗ`), and invisible characters such as the zero-width space that often hides in copied Khmer text (the message says so: retype the name). Names are compared in Unicode NFC, so the same Khmer name typed with its marks in a different order is still one folder. `output` is limited to 240 bytes in UTF-8 (a Khmer character takes 3).
- A scene needs a `speaker` with uploaded audio, or a `description`.
- **One scene, several speakers**: repeat the scene in several entries (one per speaker or description); all their files go into the same folder. Every entry with a `description` but no `speaker` gets its own designed voice: `auto_<scene>`, then `auto_<scene>_2`, `auto_<scene>_3`, …; messages call the entries `market #1`, `market #2`, …
- A repeated scene must be spelled exactly the same (`market`, not `Market`). Outputs are compared without case (`m_01.wav` and `M_01.WAV` clash), because they become file and folder names.
- Unknown fields are reported as warnings and ignored. At most 5,000 scripts and 5 MB.
- The old key names (`"speaker"` for the folder, `"sample"` for the voice) are refused with a message telling you to rename them.

### 2. Validate and upload speakers

Paste or **Upload .json**, then **Validate**. Every problem is listed at once, e.g. `male › script 2 (m_0002.wav): duplicate output`. The server checks the batch again when you press **Generate all**.

The **Speakers** panel has one row per speaker id (a saved sample): ✅ uploaded, ⚠️ will use the description, or ❌ missing. Upload (with an optional transcript), replace, play or delete it there; the batch is checked again right away. **Use saved…** gives a speaker the voice of a saved sample with another name (e.g. `voice_1` for `សុខា`): the voice and its transcript are copied to the speaker's id, the original stays as it is, and the JSON does not change. An entry without `"speaker"` uses the id `auto_<scene>` (`auto_<scene>_2`, … for more entries of the same scene). Speakers are the same saved samples as in the Clone voice tab.

**Conversation** (below the JSON) reads the valid batch as a dialogue: scene by scene, every
speaker's lines merged in story order (output names sorted naturally, so `s05_0002` comes before
`s05_0010`), shown as `Speaker: words` with one colour per speaker in every scene. Once a job runs,
each finished line has a player, so you can listen to the scene in order.

### 3. Generate

**Generate all** starts a job. Scripts run one at a time on the GPU, in JSON order (Text → Speech and Clone requests still go first). The page polls every 1.5 s and shows a progress bar, counts per scene, and each row's status (`pending → running → done / error`) and voice mode. Only one job runs at a time; **Cancel job** stops the scripts that have not started. **Generate** on a finished row makes it again. Reloading the page picks the job up again.

How each scene gets its voice, checked again before every script:

- speaker audio **with** transcript → cloned with the transcript (closest match)
- speaker audio without transcript → timbre cloned
- no audio, but a `description` → the **first** script is designed from the description (+ seed, default 42) and saved as the scene's speaker (🎨 auto), with its text as transcript; the other scripts clone it, so the scene keeps one voice. Don't like it? Delete or replace the speaker, then **Generate** the rows again.

A failed script (e.g. GPU out of memory) is marked `error` with its message, and the job goes on.

### 4. Download

- Each finished row has a player and **Download**.
- **Download ZIP** (as soon as one script is done, also during the job) gives `khmervox_<job_id>.zip`:

```
male/m_0001.wav
male/m_0002.wav
female/f_0001.wav
manifest.json
```

`manifest.json` lists every file in the ZIP (UTF-8):

```json
[
  {
    "output": "m_0001.wav",
    "scene": "male",
    "speaker": "voice_1",
    "text": "សួស្ដី ខ្ញុំឈ្មោះ មករា",
    "mode": "design",
    "duration_sec": 2.4
  }
]
```

On Colab the files are in `/content/outputs/<job_id>/<scene>/<output>`, with `job.json` holding every script's status.

**Time:** on a T4, about 0.15–0.2 s of generation per character; 1,000 scripts of 50 characters take about 3 hours. Keep the Colab tab active (free Colab can disconnect long or idle sessions), and download the ZIP now and then during a long job.

## API

All endpoints need the session cookie. Errors are `{"error": "...", "details": [...]}`.

| Method + path | |
|---|---|
| `GET /health` | model status, device, GPU, memory, disk, limits |
| `POST /tts` | `{text, description?, seed?}` → `202 {task_id}` |
| `POST /tts/clone` | multipart `text` + `sample_audio` **or** `sample_id`, `sample_text?` → `202 {task_id, mode}` |
| `GET /tts/tasks/{task_id}` · `/audio` | task status · WAV |
| `GET /samples` · `POST /samples` | list · upload (`id`, `audio`, `transcript?`) |
| `POST /samples/from-task` | save a finished clip as a sample |
| `POST /samples/copy` | `{from_id, to_id}`: copy a saved sample to another id |
| `GET /samples/export` · `POST /samples/import` | all samples as a ZIP · add samples from a ZIP (`file`, `replace`) |
| `GET /samples/{id}/audio` · `DELETE /samples/{id}` | play · delete |
| `POST /batch` | batch JSON (JSONC) → `202 {job_id, warnings}` |
| `GET /batch/current` · `GET /batch/{job_id}` | newest job · job status |
| `POST /batch/{job_id}/item/{output}` | generate one script again |
| `POST /batch/{job_id}/cancel` | cancel pending scripts |
| `GET /files/{job_id}/{output}` | one finished WAV |
| `GET /batch/{job_id}/zip` | ZIP of finished files + manifest |

## Develop

```bash
# Backend (Python 3.10+, ffmpeg)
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

Run the whole app on your computer without a GPU (fake engine: tones instead of speech):

```bash
cd frontend && npm run build && cd ..
python -m backend                          # prints http://127.0.0.1:8000/?key=...
KHMERVOX_FAKE_DELAY=1 python -m backend    # slow fake clips, to watch batch progress
```

## Layout

```
notebook/khmervox_colab.ipynb   Colab entry point: config, install, build, run, link, smoke test
backend/                        FastAPI app + tests/
  main.py        routes, static frontend, errors       auth.py      key → cookie, wrong-key limit
  config.py      KHMERVOX_* settings                   tts_engine.py VoxCPM2 / fake engine, GPU lock
  tasks.py       Text → Speech / Clone tasks            samples.py   reference voices (ffmpeg)
  validation.py  JSONC + batch rules                    jobs.py      batch queue and worker
  zipper.py      streamed ZIP + manifest
frontend/                       React + Vite + TypeScript (src/api, components, tabs, lib, styles)
tests/validation_cases.json     batch validation cases shared by pytest and Vitest
examples/batch.example.jsonc    example batch
```

The full spec is kept in the "Application Engineer" Claude project (`khmervox-spec.md`).
