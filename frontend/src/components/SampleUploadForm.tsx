import { useState } from 'react';
import { uploadSample } from '../api/client';
import type { SamplesState } from '../lib/samples';
import { ErrorBox } from './ErrorBox';

interface Props {
  sampleId: string;
  samples: SamplesState;
  maxUploadMb: number;
  replacing: boolean;
  onDone: () => void;
  onCancel: () => void;
}

const ACCEPT = 'audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm';

/** Upload a reference voice under a fixed id (Batch Samples panel, spec 2.3 D4). */
export function SampleUploadForm({
  sampleId,
  samples,
  maxUploadMb,
  replacing,
  onDone,
  onCancel,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [transcript, setTranscript] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const tooBig = file !== null && file.size > maxUploadMb * 1024 * 1024;

  const submit = async () => {
    if (!file || tooBig || busy) return;
    setBusy(true);
    setError(null);
    try {
      await uploadSample(sampleId, file, transcript);
      await samples.refresh();
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="upload-form">
      <input
        type="file"
        accept={ACCEPT}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        disabled={busy}
      />
      <input
        type="text"
        lang="km"
        placeholder="Transcript (optional): the exact words spoken"
        value={transcript}
        onChange={(e) => setTranscript(e.target.value)}
        disabled={busy}
      />
      {tooBig && (
        <span className="field__hint field__hint--error">Larger than {maxUploadMb} MB.</span>
      )}
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => void submit()}
          disabled={!file || tooBig || busy}
        >
          {busy ? 'Uploading…' : replacing ? `Replace ${sampleId}` : `Upload as ${sampleId}`}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
      <ErrorBox error={error} />
    </div>
  );
}
