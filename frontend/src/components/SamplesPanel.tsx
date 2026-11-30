import { useState } from 'react';
import { sampleAudioUrl } from '../api/client';
import type { BatchSpeaker } from '../lib/batch';
import { sampleRows, type SampleRow } from '../lib/sampleRows';
import type { SamplesState } from '../lib/samples';
import { formatDuration } from '../lib/text';
import { DeleteSampleButton } from './DeleteSampleButton';
import { SampleUploadForm } from './SampleUploadForm';

interface Props {
  speakers: BatchSpeaker[];
  samples: SamplesState;
  maxUploadMb: number;
}

function StatusCell({ row }: { row: SampleRow }) {
  if (row.status === 'uploaded' && row.uploaded) {
    const s = row.uploaded;
    const how = s.source === 'auto' ? '🎨 auto from description' : '✅ uploaded';
    return (
      <span className="status-text status-text--done">
        {how} · {formatDuration(s.duration_sec)} ·{' '}
        {s.transcript ? 'with transcript' : 'no transcript'}
        {s.warning && <span className="warn-text"> · ⚠️ {s.warning}</span>}
      </span>
    );
  }
  if (row.status === 'description') {
    return (
      <span className="status-text status-text--warn">
        ⚠️ will use description: the first script is designed, then cloned for the rest
      </span>
    );
  }
  return (
    <span className="status-text status-text--error">
      ❌ missing: upload audio or add a description
    </span>
  );
}

export function SamplesPanel({ speakers, samples, maxUploadMb }: Props) {
  const [uploading, setUploading] = useState<string | null>(null);
  const rows = sampleRows(speakers, samples.samples);

  return (
    <section className="card">
      <h2 className="card__title">Samples</h2>
      <p className="muted">
        Every script of a speaker uses that speaker's sample. Upload a reference voice for each id,
        or leave it to the description.
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Sample</th>
              <th>Speakers · description</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <code>{row.id}</code>
                  {row.auto && <div className="muted small">no "sample" in JSON</div>}
                </td>
                <td>
                  {row.speakers.map((sp) => (
                    <div key={sp.speaker}>
                      <b>{sp.speaker}</b>
                      {sp.description && (
                        <span className="muted" lang="km">
                          {' '}
                          · {sp.description}
                        </span>
                      )}
                    </div>
                  ))}
                </td>
                <td>
                  <StatusCell row={row} />
                  {row.uploaded && (
                    <audio
                      key={row.uploaded.uploaded_at}
                      controls
                      preload="none"
                      className="preview preview--small"
                      src={`${sampleAudioUrl(row.id)}?v=${encodeURIComponent(row.uploaded.uploaded_at)}`}
                    />
                  )}
                  {uploading === row.id && (
                    <SampleUploadForm
                      sampleId={row.id}
                      samples={samples}
                      maxUploadMb={maxUploadMb}
                      replacing={row.uploaded !== null}
                      onDone={() => setUploading(null)}
                      onCancel={() => setUploading(null)}
                    />
                  )}
                </td>
                <td className="cell-actions">
                  {uploading !== row.id && (
                    <button
                      type="button"
                      className="btn btn--ghost"
                      onClick={() => setUploading(row.id)}
                    >
                      {row.uploaded ? 'Replace' : 'Upload'}
                    </button>
                  )}
                  {row.uploaded && (
                    <DeleteSampleButton
                      key={row.uploaded.uploaded_at}
                      sampleId={row.id}
                      samples={samples}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
