import { useState } from 'react';
import { saveSampleFromTask, type AudioResult } from '../api/client';
import type { Sample } from '../api/types';
import { isValidSampleId, nextSampleId, type SamplesState } from '../lib/samples';
import { ErrorBox } from './ErrorBox';

interface Props {
  result: AudioResult;
  samples: SamplesState;
}

/**
 * "Save as sample" (spec 2.1 #2): keep a clip you like as a reference voice, so Clone voice
 * and Batch can reuse exactly that voice for other sentences.
 */
export function SaveAsSample({ result, samples }: Props) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  const [transcript, setTranscript] = useState(result.text ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState<Sample | null>(null);

  if (!result.taskId) return null;
  const taskId = result.taskId;

  const trimmedId = id.trim().normalize('NFC');
  const validId = isValidSampleId(trimmedId);
  const exists = samples.samples.some((s) => s.id === trimmedId);

  const start = () => {
    setId(nextSampleId(samples.samples));
    setTranscript(result.text ?? '');
    setSaved(null);
    setError(null);
    setOpen(true);
  };

  const save = async () => {
    if (!validId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sample = await saveSampleFromTask(taskId, trimmedId, transcript);
      setSaved(sample);
      setOpen(false);
      await samples.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div className="save-sample">
        {saved ? (
          <p className="save-sample__done">
            ✓ Saved as <code>{saved.id}</code>. Use it in <a href="#clone">Clone voice</a>, or in
            your batch JSON as <code>"speaker": "{saved.id}"</code>.
          </p>
        ) : (
          <button type="button" className="btn btn--ghost" onClick={start}>
            Save as sample…
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="save-sample save-sample--open">
      <div className="field-row">
        <label className="field field--seed">
          <span className="field__label">Sample id</span>
          <input
            type="text"
            lang="km"
            value={id}
            onChange={(e) => setId(e.target.value)}
            aria-invalid={!validId}
            disabled={busy}
          />
          <span className={`field__hint${validId ? '' : ' field__hint--error'}`}>
            {validId
              ? exists
                ? `Replaces the existing ${trimmedId}`
                : 'Latin or Khmer letters, digits, _ or -'
              : 'Latin or Khmer letters, digits, _ or - (no spaces, max 64)'}
          </span>
        </label>
        <label className="field field--grow">
          <span className="field__label">Transcript</span>
          <input
            type="text"
            lang="km"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            disabled={busy}
          />
          <span className="field__hint">
            The words spoken in this clip. Cloning matches the voice best when it is exact.
          </span>
        </label>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => void save()}
          disabled={!validId || busy}
        >
          {busy ? 'Saving…' : exists ? `Replace ${trimmedId}` : `Save as ${trimmedId || 'sample'}`}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => setOpen(false)}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}
