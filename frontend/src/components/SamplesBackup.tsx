import { useState } from 'react';
import { importSamples, SAMPLES_EXPORT_URL, type ImportReport } from '../api/client';
import type { SamplesState } from '../lib/samples';
import { ErrorBox } from './ErrorBox';

interface Props {
  samples: SamplesState;
}

const MAX_ZIP_MB = 200;

/**
 * Export all saved samples as a ZIP, or import one (e.g. in a new Colab session).
 * Existing ids are skipped unless "Replace" is ticked.
 */
export function SamplesBackup({ samples }: Props) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const tooBig = file !== null && file.size > MAX_ZIP_MB * 1024 * 1024;
  const count = samples.samples.length;

  const submit = async () => {
    if (!file || tooBig || busy) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      setReport(await importSamples(file, replace));
      setFile(null);
      setFileKey((k) => k + 1);
      await samples.refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="backup">
      <div className="actions">
        {count > 0 ? (
          <a
            className="btn btn--ghost btn--sm"
            href={SAMPLES_EXPORT_URL}
            download
            title="Download every saved sample (audio + transcript) as a ZIP"
          >
            ⬇ Export samples ({count})
          </a>
        ) : (
          <button type="button" className="btn btn--ghost btn--sm" disabled>
            ⬇ Export samples
          </button>
        )}
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          ⬆ Import samples…
        </button>
      </div>

      {open && (
        <div className="upload-form backup__form">
          <input
            key={fileKey}
            type="file"
            accept=".zip,application/zip"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setReport(null);
            }}
            disabled={busy}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={replace}
              onChange={(e) => setReplace(e.target.checked)}
              disabled={busy}
            />
            Replace samples with the same id
          </label>
          {tooBig && (
            <span className="field__hint field__hint--error">Larger than {MAX_ZIP_MB} MB.</span>
          )}
          <div className="actions">
            <button
              type="button"
              className="btn"
              onClick={() => void submit()}
              disabled={!file || tooBig || busy}
            >
              {busy ? 'Importing…' : 'Import'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setOpen(false)}
              disabled={busy}
            >
              Close
            </button>
          </div>
          <ErrorBox error={error} />
          {report && <ImportResult report={report} />}
        </div>
      )}
    </div>
  );
}

function ImportResult({ report }: { report: ImportReport }) {
  const { imported, skipped, failed } = report;
  return (
    <div className="backup__result small" role="status">
      <strong>
        {imported.length} imported, {skipped.length} skipped, {failed.length} failed
      </strong>
      {imported.length > 0 && (
        <div className="c-done" lang="km">
          ✓ {imported.join(', ')}
        </div>
      )}
      {skipped.length > 0 && (
        <div className="muted" lang="km">
          Skipped (already exists): {skipped.map((s) => s.id).join(', ')}. Tick "Replace" to
          overwrite them.
        </div>
      )}
      {failed.length > 0 && (
        <ul className="error-text" lang="km">
          {failed.map((f) => (
            <li key={f.id}>
              {f.id}: {f.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
