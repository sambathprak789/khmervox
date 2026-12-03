import { useEffect, useMemo, useState } from 'react';
import { generateClone, sampleAudioUrl } from '../api/client';
import { DEFAULT_LIMITS, type TaskInfo } from '../api/types';
import { AudioPlayer } from '../components/AudioPlayer';
import { DeleteSampleButton } from '../components/DeleteSampleButton';
import { ErrorBox } from '../components/ErrorBox';
import { SamplesBackup } from '../components/SamplesBackup';
import { SaveAsSample } from '../components/SaveAsSample';
import type { SamplesState } from '../lib/samples';
import { useStoredString } from '../lib/storage';
import { useTaskRunner } from '../lib/useTaskRunner';
import { charCount, formatDuration, textProblem } from '../lib/text';
import type { HealthState } from '../lib/useHealth';

interface Props {
  health: HealthState;
  samples: SamplesState;
}

type Source = 'upload' | 'saved';

const ACCEPT = 'audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm';

function progressLabel(task: TaskInfo | null): string {
  if (!task) return 'Uploading…';
  const s = `${Math.round(task.elapsed_sec)} s`;
  return task.status === 'pending' ? `Waiting for the GPU… ${s}` : `Generating… ${s}`;
}

function FilePreview({ file }: { file: File }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <audio controls src={url} preload="metadata" className="preview" />;
}

export function CloneTab({ health, samples }: Props) {
  const ready = health.kind === 'ready';
  const [text, setText] = useStoredString('khmervox.clone.text', '');
  const [sourceRaw, setSource] = useStoredString('khmervox.clone.source', 'saved');
  const source: Source = sourceRaw === 'upload' ? 'upload' : 'saved';
  // A chosen file cannot be remembered by the browser; it has to be picked again after a reload.
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [sampleId, setSampleId] = useStoredString('khmervox.clone.sample', '');
  const [transcript, setTranscript] = useStoredString('khmervox.clone.transcript', '');
  const runner = useTaskRunner('khmervox.clone.last', ready);
  const { busy, task, error, result } = runner;

  const limits = 'health' in health ? health.health.limits : DEFAULT_LIMITS;
  const problem = textProblem(text, limits.max_text_chars);
  const selected = samples.samples.find((s) => s.id === sampleId) ?? null;
  const fileTooBig = file !== null && file.size > limits.max_upload_mb * 1024 * 1024;
  const hasSource = source === 'upload' ? file !== null && !fileTooBig : selected !== null;
  const canGenerate = ready && !busy && problem === null && hasSource;

  const willUseTranscript =
    transcript.trim() !== '' || (source === 'saved' && !!selected?.transcript);

  const generate = async () => {
    if (!canGenerate) return;
    await runner.run(text, (opts) =>
      generateClone(
        {
          text,
          file: source === 'upload' ? file : null,
          sampleId: source === 'saved' ? sampleId : null,
          transcript,
        },
        opts,
      ),
    );
  };

  const clear = () => {
    runner.clear();
    setText('');
    setSource('saved');
    setFile(null);
    setFileKey((k) => k + 1);
    setSampleId('');
    setTranscript('');
  };

  return (
    <section className="card">
      <h2 className="card__title">Clone voice</h2>
      <p className="muted">
        Read new text in the voice of a reference clip (3–30 s of clear speech works best). Only use
        voices whose owner agreed to be cloned.
      </p>

      <label className="field">
        <span className="field__label">Text</span>
        <textarea
          lang="km"
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void generate();
          }}
          placeholder="តើអ្នកសុខសប្បាយទេ?"
          disabled={busy}
        />
        <span className={`field__hint${problem === 'too_long' ? ' field__hint--error' : ''}`}>
          {charCount(text)} / {limits.max_text_chars} characters · Ctrl+Enter to generate
        </span>
      </label>

      <fieldset className="field" disabled={busy}>
        <legend className="field__label">Reference voice</legend>
        <div className="segmented" role="radiogroup">
          <label className={source === 'saved' ? 'is-on' : ''}>
            <input
              type="radio"
              name="clone-source"
              checked={source === 'saved'}
              onChange={() => setSource('saved')}
            />
            Saved sample ({samples.samples.length})
          </label>
          <label className={source === 'upload' ? 'is-on' : ''}>
            <input
              type="radio"
              name="clone-source"
              checked={source === 'upload'}
              onChange={() => setSource('upload')}
            />
            Upload a file
          </label>
        </div>
        <SamplesBackup samples={samples} />

        {source === 'saved' ? (
          samples.samples.length === 0 ? (
            <p className="muted">
              No saved samples yet. Use <b>Save as sample…</b> under a clip you like, or upload a
              file.
            </p>
          ) : (
            <div className="source-box">
              <div className="select-row">
                <select value={sampleId} onChange={(e) => setSampleId(e.target.value)}>
                  <option value="">Choose a sample…</option>
                  {samples.samples.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id} · {formatDuration(s.duration_sec)}
                      {s.transcript ? ' · with transcript' : ''}
                    </option>
                  ))}
                </select>
                {selected && (
                  <DeleteSampleButton
                    key={selected.id}
                    sampleId={selected.id}
                    samples={samples}
                    onDeleted={() => setSampleId('')}
                  />
                )}
              </div>
              {selected && (
                <>
                  <audio
                    key={`${selected.id}-${selected.uploaded_at}`}
                    controls
                    src={`${sampleAudioUrl(selected.id)}?v=${encodeURIComponent(selected.uploaded_at)}`}
                    preload="metadata"
                    className="preview"
                  />
                  {selected.transcript && (
                    <p className="muted" lang="km">
                      Saved transcript: {selected.transcript}
                    </p>
                  )}
                  {selected.warning && <p className="warn-text">⚠️ {selected.warning}</p>}
                </>
              )}
            </div>
          )
        ) : (
          <div className="source-box">
            <input
              key={fileKey}
              type="file"
              accept={ACCEPT}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {file && <FilePreview file={file} />}
            {fileTooBig && (
              <p className="field__hint field__hint--error">
                The file is larger than {limits.max_upload_mb} MB.
              </p>
            )}
            <span className="field__hint">
              WAV, MP3, M4A, OGG, FLAC or WEBM, up to {limits.max_upload_mb} MB.
            </span>
          </div>
        )}
      </fieldset>

      <label className="field">
        <span className="field__label">
          Transcript of the reference <span className="muted">(optional)</span>
        </span>
        <input
          type="text"
          lang="km"
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder={
            source === 'saved' && selected?.transcript
              ? 'Empty = use the saved transcript'
              : 'The exact words spoken in the reference clip'
          }
          disabled={busy}
        />
        <span className="field__hint">
          {willUseTranscript
            ? 'Mode: clone with transcript (closest match to the reference voice).'
            : 'Mode: clone timbre only. Adding the exact transcript usually sounds closer.'}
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
              <span className="spinner" aria-hidden="true" /> {progressLabel(task)}
            </>
          ) : (
            'Generate'
          )}
        </button>
        {!ready && <span className="muted">Waiting for the backend to be ready…</span>}
        <button
          type="button"
          className="btn btn--ghost btn--sm actions__end"
          onClick={clear}
          title="Clear the text, reference choice, transcript and last clip (in this browser)"
        >
          Clear
        </button>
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
