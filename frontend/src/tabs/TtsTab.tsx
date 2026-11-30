import { useEffect, useRef, useState } from 'react';
import { generateTts, type AudioResult } from '../api/client';
import { DEFAULT_LIMITS, type TaskInfo } from '../api/types';
import { AudioPlayer } from '../components/AudioPlayer';
import { ErrorBox } from '../components/ErrorBox';
import { SaveAsSample } from '../components/SaveAsSample';
import type { SamplesState } from '../lib/samples';
import { DEFAULT_SEED, parseSeed, randomSeed } from '../lib/seed';
import { useStoredString } from '../lib/storage';
import { charCount, textProblem } from '../lib/text';
import type { HealthState } from '../lib/useHealth';

interface Props {
  health: HealthState;
  samples: SamplesState;
}

const MAX_DESCRIPTION_CHARS = 300; // spec 5.4

function progressLabel(task: TaskInfo | null): string {
  if (!task) return 'Starting…';
  const s = `${Math.round(task.elapsed_sec)} s`;
  return task.status === 'pending' ? `Waiting for the GPU… ${s}` : `Generating… ${s}`;
}

export function TtsTab({ health, samples }: Props) {
  const [text, setText] = useState('');
  const [description, setDescription] = useStoredString('khmervox.tts.description', '');
  const [seedRaw, setSeedRaw] = useStoredString('khmervox.tts.seed', String(DEFAULT_SEED));
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<TaskInfo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AudioResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const ready = health.kind === 'ready';
  const limits = 'health' in health ? health.health.limits : DEFAULT_LIMITS;
  const count = charCount(text);
  const problem = textProblem(text, limits.max_text_chars);
  const descCount = charCount(description.trim());
  const descTooLong = descCount > MAX_DESCRIPTION_CHARS;
  const { seed, valid: seedValid } = parseSeed(seedRaw);
  const canGenerate = ready && !busy && problem === null && !descTooLong && seedValid;

  const generate = async () => {
    if (!canGenerate) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setTask(null);
    setError(null);
    try {
      setResult(
        await generateTts({ text, description, seed }, { signal: ctrl.signal, onUpdate: setTask }),
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2 className="card__title">Text → Speech</h2>
      <p className="muted">
        Type Khmer (or any supported language) text. Describe a voice, or leave it empty for the
        model's default voice. The same seed gives (nearly) the same voice each time.
      </p>

      <label className="field">
        <span className="field__label">Text</span>
        <textarea
          lang="km"
          rows={6}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void generate();
          }}
          placeholder="សួស្ដី ខ្ញុំឈ្មោះ មករា"
          disabled={busy}
        />
        <span className={`field__hint${problem === 'too_long' ? ' field__hint--error' : ''}`}>
          {count} / {limits.max_text_chars} characters · Ctrl+Enter to generate
        </span>
      </label>

      <div className="field-row">
        <label className="field field--grow">
          <span className="field__label">
            Voice description <span className="muted">(optional)</span>
          </span>
          <input
            type="text"
            lang="km"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="សម្លេងបុរស អាយុ ២៥-៣០ ឆ្នាំ"
            disabled={busy}
          />
          <span className={`field__hint${descTooLong ? ' field__hint--error' : ''}`}>
            {descCount} / {MAX_DESCRIPTION_CHARS} characters · gender, age, tone, pace…
          </span>
        </label>

        <label className="field field--seed">
          <span className="field__label">Seed</span>
          <div className="input-group">
            <input
              type="text"
              inputMode="numeric"
              value={seedRaw}
              onChange={(e) => setSeedRaw(e.target.value)}
              aria-invalid={!seedValid}
              disabled={busy}
            />
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              onClick={() => setSeedRaw(String(randomSeed()))}
              title="New random seed (a different voice)"
              aria-label="New random seed"
              disabled={busy}
            >
              🎲
            </button>
          </div>
          <span className={`field__hint${seedValid ? '' : ' field__hint--error'}`}>
            {seedValid ? 'Empty = random every time' : 'Whole number, 0 – 2147483647'}
          </span>
        </label>
      </div>

      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => void generate()}
          disabled={!canGenerate}
        >
          {busy ? (
            <>
              <span className="spinner" aria-hidden="true" /> {progressLabel(task)}
            </>
          ) : (
            'Generate'
          )}
        </button>
        {!ready && <span className="muted">Waiting for the backend to be ready…</span>}
      </div>

      <ErrorBox error={error} />
      {result && (
        <>
          <AudioPlayer result={result} />
          <SaveAsSample key={result.taskId} result={result} samples={samples} />
        </>
      )}
    </section>
  );
}
