import { useState } from 'react';
import { copySample, sampleAudioUrl } from '../api/client';
import type { SamplesState } from '../lib/samples';
import { formatDuration } from '../lib/text';
import { ErrorBox } from './ErrorBox';

interface Props {
  speakerId: string;
  samples: SamplesState;
  replacing: boolean;
  onDone: () => void;
  onCancel: () => void;
}

/**
 * "Use saved…": give a speaker the voice of a saved sample with another name
 * (e.g. voice_1 for សុខា). The sample is copied; the original stays as it is.
 */
export function UseSavedSampleForm({ speakerId, samples, replacing, onDone, onCancel }: Props) {
  const choices = samples.samples.filter((s) => s.id !== speakerId);
  const [fromId, setFromId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const chosen = choices.find((s) => s.id === fromId) ?? null;

  const submit = async () => {
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      await copySample(chosen.id, speakerId);
      await samples.refresh();
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (choices.length === 0) {
    return (
      <div className="upload-form">
        <span className="muted">No other saved samples yet. Upload a file instead.</span>
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="upload-form">
      <select value={fromId} onChange={(e) => setFromId(e.target.value)} disabled={busy} lang="km">
        <option value="">Choose a saved sample…</option>
        {choices.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id} · {formatDuration(s.duration_sec)}
            {s.transcript ? ' · with transcript' : ''}
          </option>
        ))}
      </select>
      {chosen && (
        <audio
          key={`${chosen.id}-${chosen.uploaded_at}`}
          controls
          preload="metadata"
          className="preview preview--small"
          src={`${sampleAudioUrl(chosen.id)}?v=${encodeURIComponent(chosen.uploaded_at)}`}
        />
      )}
      <span className="field__hint">
        The voice (and its transcript) is copied to <code>{speakerId}</code>;{' '}
        {chosen ? chosen.id : 'the original'} stays as it is.
      </span>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => void submit()}
          disabled={!chosen || busy}
        >
          {busy ? 'Copying…' : replacing ? `Replace ${speakerId}` : `Use for ${speakerId}`}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}
