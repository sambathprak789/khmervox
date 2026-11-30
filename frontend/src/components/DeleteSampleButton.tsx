import { useState } from 'react';
import { deleteSample } from '../api/client';
import type { SamplesState } from '../lib/samples';
import { ErrorBox } from './ErrorBox';

interface Props {
  sampleId: string;
  samples: SamplesState;
  onDeleted?: () => void;
}

/** 🗑 Delete with an in-page "are you sure?" step (spec change 6.3). No browser popups. */
export function DeleteSampleButton({ sampleId, samples, onDeleted }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteSample(sampleId);
      setConfirming(false);
      onDeleted?.();
      await samples.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  if (!confirming) {
    return (
      <button
        type="button"
        className="btn btn--ghost btn--danger-text"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
      >
        🗑 Delete
      </button>
    );
  }

  return (
    <div className="confirm" role="alertdialog" aria-label={`Delete ${sampleId}`}>
      <span>
        Delete <code>{sampleId}</code>? This cannot be undone.
      </span>
      <button
        type="button"
        className="btn btn--danger"
        onClick={() => void remove()}
        disabled={busy}
      >
        {busy ? 'Deleting…' : 'Delete'}
      </button>
      <button
        type="button"
        className="btn btn--ghost"
        onClick={() => setConfirming(false)}
        disabled={busy}
      >
        Cancel
      </button>
      <ErrorBox error={error} />
    </div>
  );
}
