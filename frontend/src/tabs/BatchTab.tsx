import { useEffect, useMemo, useState } from 'react';
import example from '../../../examples/batch.example.jsonc?raw';
import { DEFAULT_LIMITS } from '../api/types';
import { ResultsTable } from '../components/ResultsTable';
import { SamplesPanel } from '../components/SamplesPanel';
import { partialSpeakers, validateBatch, type ValidationResult } from '../lib/batch';
import type { SamplesState } from '../lib/samples';
import type { HealthState } from '../lib/useHealth';

interface Props {
  health: HealthState;
  samples: SamplesState;
}

const SHOW_MAX = 200; // problems listed before "… and N more"

function ProblemList({ kind, items }: { kind: 'error' | 'warning'; items: string[] }) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, SHOW_MAX);
  const title =
    kind === 'error'
      ? `${items.length} problem${items.length === 1 ? '' : 's'} to fix`
      : `${items.length} warning${items.length === 1 ? '' : 's'}`;
  return (
    <div className={`alert alert--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <strong>{title}</strong>
      <ul lang="km">
        {shown.map((m, i) => (
          <li key={i}>{m}</li>
        ))}
      </ul>
      {items.length > shown.length && (
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAll(true)}>
          Show all {items.length}
        </button>
      )}
    </div>
  );
}

export function BatchTab({ health, samples }: Props) {
  const [text, setText] = useState('');
  const [validated, setValidated] = useState<string | null>(null); // the text that was validated
  const [fileError, setFileError] = useState<string | null>(null);

  const limits = 'health' in health ? health.health.limits : DEFAULT_LIMITS;
  const withAudio = useMemo(() => new Set(samples.samples.map((s) => s.id)), [samples.samples]);

  // Re-checked whenever the saved samples change (an upload can fix "no voice").
  const result: ValidationResult | null = useMemo(
    () =>
      validated === null
        ? null
        : validateBatch(validated, withAudio, limits.max_scripts, limits.max_text_chars),
    [validated, withAudio, limits.max_scripts, limits.max_text_chars],
  );
  const stale = validated !== null && validated !== text;
  // With errors, still show the samples we can read, so a missing voice can be uploaded.
  const panelSpeakers = useMemo(
    () =>
      result === null ? [] : result.ok ? (result.speakers ?? []) : partialSpeakers(validated ?? ''),
    [result, validated],
  );

  useEffect(() => {
    if (validated !== null) void samples.refresh();
    // Only when a new JSON is validated, so the sample statuses are fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validated]);

  const bytes = useMemo(() => new TextEncoder().encode(text).length, [text]);
  const tooBig = bytes > limits.max_json_mb * 1024 * 1024;

  const loadFile = async (file: File | undefined) => {
    setFileError(null);
    if (!file) return;
    if (file.size > limits.max_json_mb * 1024 * 1024) {
      setFileError(`The file is larger than ${limits.max_json_mb} MB.`);
      return;
    }
    const content = await file.text();
    setText(content);
    setValidated(content);
  };

  return (
    <>
      <section className="card">
        <h2 className="card__title">Batch JSON</h2>
        <p className="muted">
          Paste or upload the batch: an array of speakers, each with a sample and scripts. Comments
          (<code>//</code>, <code>/* */</code>) and trailing commas are allowed.
        </p>
        <label className="field">
          <span className="field__label">JSON</span>
          <textarea
            className="mono json-input"
            rows={14}
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={
              '[\n  {\n    "speaker": "male",\n    "sample": "voice_1",\n    "scripts": [ { "text": "សួស្ដី", "output": "m_0001.wav" } ]\n  }\n]'
            }
          />
          <span className={`field__hint${tooBig ? ' field__hint--error' : ''}`}>
            {(bytes / 1024).toFixed(1)} KB of {limits.max_json_mb} MB
            {stale && ' · edited since the last check: press Validate'}
          </span>
        </label>
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => setValidated(text)}
            disabled={!text.trim() || tooBig}
          >
            Validate
          </button>
          <label className="btn btn--ghost file-btn">
            Upload .json
            <input
              type="file"
              accept=".json,.jsonc,.txt,application/json"
              onChange={(e) => {
                void loadFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setText(example);
              setValidated(example);
            }}
          >
            Load example
          </button>
        </div>
        {fileError && <div className="alert alert--error">{fileError}</div>}
        {result && (
          <>
            <ProblemList kind="error" items={result.errors} />
            <ProblemList kind="warning" items={result.warnings} />
            {result.ok && (
              <p className="ok-text">
                ✓ Valid: {result.speakers?.length} speaker{result.speakers?.length === 1 ? '' : 's'}
                , {result.script_count} script{result.script_count === 1 ? '' : 's'}.
              </p>
            )}
          </>
        )}
      </section>

      {panelSpeakers.length > 0 && (
        <SamplesPanel
          speakers={panelSpeakers}
          samples={samples}
          maxUploadMb={limits.max_upload_mb}
        />
      )}
      {result?.ok && result.speakers && (
        <>
          <section className="card">
            <div className="actions">
              <button type="button" className="btn" disabled title="Milestone 5">
                Generate all
              </button>
              <span className="muted">Generation arrives in Milestone 5.</span>
            </div>
          </section>
          <ResultsTable speakers={result.speakers} />
        </>
      )}
    </>
  );
}
