import { useEffect, useMemo, useRef, useState } from 'react';
import example from '../../../examples/batch.example.jsonc?raw';
import { zipUrl } from '../api/client';
import { DEFAULT_LIMITS } from '../api/types';
import { Conversation } from '../components/Conversation';
import { ErrorBox } from '../components/ErrorBox';
import { JobProgress } from '../components/JobProgress';
import { ResultsTable } from '../components/ResultsTable';
import { SpeakersPanel } from '../components/SpeakersPanel';
import { partialScenes, validateBatch, type BatchScene, type ValidationResult } from '../lib/batch';
import { fromBatch, fromJob } from '../lib/table';
import { useUnsavedFiles } from '../lib/unsaved';
import { useJob } from '../lib/useJob';
import type { SamplesState } from '../lib/samples';
import { clearStored, loadStored, saveStored, useStoredString } from '../lib/storage';
import type { HealthState } from '../lib/useHealth';

interface Props {
  health: HealthState;
  samples: SamplesState;
  /** JSON sent from the "Script → JSON" tab; a new n means a new send. */
  incoming?: { json: string; n: number } | null;
}

/** "2 scenes (3 entries), 5 scripts": a scene can have several entries, one per speaker. */
function validSummary(r: ValidationResult): string {
  const entries = r.scenes?.length ?? 0;
  const scenes = new Set(r.scenes?.map((s) => s.scene)).size;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const sceneText =
    entries === scenes
      ? plural(scenes, 'scene')
      : `${plural(scenes, 'scene')} (${entries} entries)`;
  return `${sceneText}, ${plural(r.script_count, 'script')}`;
}

const SHOW_MAX = 200; // problems listed before "… and N more"

const KEY_PREFIX = 'khmervox.batch.';
const KEY_JSON = `${KEY_PREFIX}json`;
const KEY_VALIDATED = `${KEY_PREFIX}validated`;
const KEY_VIEW = `${KEY_PREFIX}view`;
/** localStorage holds about 5 MB per site; larger JSON is not kept across reloads. */
const REMEMBER_MAX_BYTES = 1024 * 1024;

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

export function BatchTab({ health, samples, incoming }: Props) {
  // The JSON (up to REMEMBER_MAX_BYTES) and whether it was validated survive a reload.
  const [text, setText] = useState(() => loadStored(KEY_JSON) ?? '');
  const [validated, setValidated] = useState<string | null>(() =>
    loadStored(KEY_VALIDATED) === '1' ? (loadStored(KEY_JSON) ?? null) : null,
  ); // the text that was validated
  const [fileError, setFileError] = useState<string | null>(null);
  // Which one the table shows: the job, or a batch validated after it.
  const [viewRaw, setView] = useStoredString(KEY_VIEW, 'job');
  const view: 'job' | 'validated' = viewRaw === 'validated' ? 'validated' : 'job';
  const [startWarnings, setStartWarnings] = useState<string[]>([]);
  const ready = health.kind === 'ready';
  const jobState = useJob(ready, () => void samples.refresh());
  const { job } = jobState;
  const jobActive = job !== null && job.status !== 'finished';
  const { unsaved, markZipped } = useUnsavedFiles(job);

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
  const showJob = job !== null && (jobActive || view === 'job' || result === null);

  // With errors, still show the samples we can read, so a missing voice can be uploaded.
  const panelScenes: BatchScene[] = useMemo(() => {
    if (showJob && job) {
      return job.scenes.map((sp) => ({
        scene: sp.scene,
        description: sp.description,
        speaker: sp.speaker,
        speaker_id: sp.speaker_id,
        seed: sp.seed,
        scripts: [],
      }));
    }
    if (result === null) return [];
    return result.ok ? (result.scenes ?? []) : partialScenes(validated ?? '');
  }, [showJob, job, result, validated]);

  // What the Conversation and Results show: the job, or the batch just validated.
  const tableScenes = useMemo(
    () =>
      showJob && job ? fromJob(job) : result?.ok && result.scenes ? fromBatch(result.scenes) : [],
    [showJob, job, result],
  );

  const validate = (t: string) => {
    setValidated(t);
    setView('validated');
    setStartWarnings([]);
    jobState.clearError();
  };

  const generateAll = async () => {
    if (!result?.ok || validated === null) return;
    const warnings = await jobState.start(validated);
    if (warnings !== null) {
      setStartWarnings(warnings);
      setView('job');
    }
  };

  useEffect(() => {
    if (validated !== null) void samples.refresh();
    // Only when a new JSON is validated, so the speaker statuses are fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validated]);

  const bytes = useMemo(() => new TextEncoder().encode(text).length, [text]);
  const tooBig = bytes > limits.max_json_mb * 1024 * 1024;
  const remembered = bytes <= REMEMBER_MAX_BYTES;

  // Remember the JSON in this browser: at once when small, debounced when large,
  // and always when the page is closed or reloaded.
  const persist = useRef<() => void>(() => undefined);
  useEffect(() => {
    persist.current = () => {
      saveStored(KEY_JSON, text && remembered ? text : null);
      saveStored(
        KEY_VALIDATED,
        remembered && validated !== null && validated === text ? '1' : null,
      );
    };
    if (bytes < 100_000) {
      persist.current();
      return;
    }
    const t = window.setTimeout(() => persist.current(), 400);
    return () => window.clearTimeout(t);
  }, [text, validated, remembered, bytes]);
  useEffect(() => {
    const flush = () => persist.current();
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  const clear = () => {
    setText('');
    setValidated(null);
    setView('job');
    setStartWarnings([]);
    setFileError(null);
    jobState.clearError();
    clearStored(KEY_PREFIX);
  };

  // A batch sent from "Script → JSON": load it and check it at once.
  const lastIncoming = useRef(0);
  useEffect(() => {
    if (!incoming || incoming.n === lastIncoming.current) return;
    lastIncoming.current = incoming.n;
    setText(incoming.json);
    validate(incoming.json);
    // validate is recreated each render; only a new send matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  const loadFile = async (file: File | undefined) => {
    setFileError(null);
    if (!file) return;
    if (file.size > limits.max_json_mb * 1024 * 1024) {
      setFileError(`The file is larger than ${limits.max_json_mb} MB.`);
      return;
    }
    const content = await file.text();
    setText(content);
    validate(content);
  };

  return (
    <>
      <section className="card">
        <h2 className="card__title">Batch JSON</h2>
        <p className="muted">
          Paste or upload the batch: an array of scenes, each with a speaker (voice) and scripts.
          Comments (<code>//</code>, <code>/* */</code>) and trailing commas are allowed.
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
              '[\n  {\n    "scene": "male",\n    "speaker": "voice_1",\n    "scripts": [ { "text": "សួស្ដី", "output": "m_0001.wav" } ]\n  }\n]'
            }
          />
          <span className={`field__hint${tooBig ? ' field__hint--error' : ''}`}>
            {(bytes / 1024).toFixed(1)} KB of {limits.max_json_mb} MB
            {stale && ' · edited since the last check: press Validate'}
            {!remembered && ' · too large to keep after a page reload (over 1 MB)'}
          </span>
        </label>
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => validate(text)}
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
              validate(example);
            }}
          >
            Load example
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm actions__end"
            onClick={clear}
            title="Clear the JSON in this browser (the job on Colab is not affected)"
          >
            Clear
          </button>
        </div>
        {fileError && <div className="alert alert--error">{fileError}</div>}
        {result && (
          <>
            <ProblemList kind="error" items={result.errors} />
            <ProblemList kind="warning" items={result.warnings} />
            {result.ok && <p className="ok-text">✓ Valid: {validSummary(result)}.</p>}
          </>
        )}
      </section>

      <Conversation scenes={tableScenes} jobId={showJob && job ? job.job_id : undefined} />

      {panelScenes.length > 0 && (
        <SpeakersPanel scenes={panelScenes} samples={samples} maxUploadMb={limits.max_upload_mb} />
      )}
      <section className="card">
        <div className="actions">
          <button
            type="button"
            className="btn"
            onClick={() => void generateAll()}
            disabled={!ready || jobActive || !result?.ok || stale}
            title={
              jobActive
                ? 'A job is running'
                : !result?.ok
                  ? 'Validate a batch without problems first'
                  : stale
                    ? 'The JSON was edited: Validate again'
                    : 'Generate every script'
            }
          >
            Generate all{result?.ok && !jobActive ? ` (${result.script_count})` : ''}
          </button>
          {!ready && <span className="muted">Waiting for the backend to be ready…</span>}
          {ready && jobActive && <span className="muted">Generating one script at a time…</span>}
          {ready && !jobActive && !result?.ok && !job && (
            <span className="muted">Validate a batch to start.</span>
          )}
        </div>
        <ErrorBox error={jobState.error} />
        {startWarnings.length > 0 && <ProblemList kind="warning" items={startWarnings} />}
        {job && showJob && <JobProgress job={job} onCancel={() => void jobState.cancel()} />}
        {job && showJob && (
          <div className="actions zip-row">
            {job.counts.done > 0 ? (
              <a className="btn" href={zipUrl(job.job_id)} download onClick={markZipped}>
                Download ZIP ({job.counts.done} file{job.counts.done === 1 ? '' : 's'})
              </a>
            ) : (
              <button type="button" className="btn" disabled>
                Download ZIP
              </button>
            )}
            <span className="muted small">
              Folders per scene + manifest.json
              {jobActive && job.counts.done > 0 && ' · has the files finished so far'}
            </span>
          </div>
        )}
        {unsaved && (
          <div className="alert alert--warning" role="status">
            <strong>Files are lost when Colab stops — download the ZIP.</strong>
            {jobActive
              ? ' You can download what is finished now, and again at the end.'
              : ' Some finished files are not in a ZIP you downloaded yet.'}
          </div>
        )}
        {job && !showJob && (
          <p className="muted small">
            The last job ({job.job_id}, {job.status}) is hidden while you work on a new batch.{' '}
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setView('job')}>
              Show it
            </button>
          </p>
        )}
      </section>

      {showJob && job ? (
        <ResultsTable
          scenes={tableScenes}
          jobId={job.job_id}
          onRegenerate={(o) => void jobState.regenerate(o)}
        />
      ) : (
        tableScenes.length > 0 && <ResultsTable scenes={tableScenes} />
      )}
    </>
  );
}
