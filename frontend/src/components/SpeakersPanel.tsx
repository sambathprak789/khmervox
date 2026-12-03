import { useState } from 'react';
import { sampleAudioUrl } from '../api/client';
import type { BatchScene } from '../lib/batch';
import { speakerRows, type SpeakerRow } from '../lib/speakerRows';
import type { SamplesState } from '../lib/samples';
import { formatDuration } from '../lib/text';
import { DeleteSampleButton } from './DeleteSampleButton';
import { SamplesBackup } from './SamplesBackup';
import { SampleUploadForm } from './SampleUploadForm';
import { UseSavedSampleForm } from './UseSavedSampleForm';

interface Props {
  scenes: BatchScene[];
  samples: SamplesState;
  maxUploadMb: number;
}

function StatusCell({ row }: { row: SpeakerRow }) {
  if (row.status === 'uploaded' && row.uploaded) {
    const s = row.uploaded;
    const how =
      s.source === 'auto'
        ? '🎨 auto from description'
        : s.source === 'copy'
          ? '✅ copied from a saved sample'
          : '✅ uploaded';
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

export function SpeakersPanel({ scenes, samples, maxUploadMb }: Props) {
  // Which row has a form open: upload a file, or use a saved sample.
  const [open, setOpen] = useState<{ id: string; kind: 'upload' | 'saved' } | null>(null);
  const close = () => setOpen(null);
  const rows = speakerRows(scenes, samples.samples);

  return (
    <section className="card">
      <h2 className="card__title">Speakers</h2>
      <p className="muted">
        Every script of a scene is read by that scene's speaker. Upload a reference voice for each
        speaker id, or leave it to the description.
      </p>
      <SamplesBackup samples={samples} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Speaker</th>
              <th>Scenes · description</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <code>{row.id}</code>
                  {row.auto && <div className="muted small">no "speaker" in JSON</div>}
                </td>
                <td>
                  {row.scenes.map((sp, i) => (
                    <div key={`${sp.scene}-${i}`}>
                      <b>{sp.scene}</b>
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
                  {open?.id === row.id && open.kind === 'upload' && (
                    <SampleUploadForm
                      sampleId={row.id}
                      samples={samples}
                      maxUploadMb={maxUploadMb}
                      replacing={row.uploaded !== null}
                      onDone={close}
                      onCancel={close}
                    />
                  )}
                  {open?.id === row.id && open.kind === 'saved' && (
                    <UseSavedSampleForm
                      speakerId={row.id}
                      samples={samples}
                      replacing={row.uploaded !== null}
                      onDone={close}
                      onCancel={close}
                    />
                  )}
                </td>
                <td className="cell-actions">
                  {open?.id !== row.id && (
                    <>
                      <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() => setOpen({ id: row.id, kind: 'upload' })}
                      >
                        {row.uploaded ? 'Replace' : 'Upload'}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost"
                        onClick={() => setOpen({ id: row.id, kind: 'saved' })}
                        title="Give this speaker the voice of a saved sample with another name"
                      >
                        Use saved…
                      </button>
                    </>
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
