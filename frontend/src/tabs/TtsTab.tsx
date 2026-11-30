import { useEffect, useRef, useState } from 'react';
import { postTts, type AudioResult } from '../api/client';
import { DEFAULT_LIMITS } from '../api/types';
import { AudioPlayer } from '../components/AudioPlayer';
import { ErrorBox } from '../components/ErrorBox';
import { charCount, textProblem } from '../lib/text';
import type { HealthState } from '../lib/useHealth';

interface Props {
  health: HealthState;
}

export function TtsTab({ health }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AudioResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const ready = health.kind === 'ready';
  const limits = 'health' in health ? health.health.limits : DEFAULT_LIMITS;
  const count = charCount(text);
  const problem = textProblem(text, limits.max_text_chars);
  const canGenerate = ready && !busy && problem === null;

  const generate = async () => {
    if (!canGenerate) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError(null);
    try {
      setResult(await postTts(text, ctrl.signal));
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
        Type Khmer (or any supported language) text. The model's default voice reads it.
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

      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => void generate()}
          disabled={!canGenerate}
        >
          {busy ? (
            <>
              <span className="spinner" aria-hidden="true" /> Generating…
            </>
          ) : (
            'Generate'
          )}
        </button>
        {!ready && <span className="muted">Waiting for the backend to be ready…</span>}
      </div>

      <ErrorBox error={error} />
      {result && <AudioPlayer result={result} />}
    </section>
  );
}
