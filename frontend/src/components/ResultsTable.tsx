import { fileUrl } from '../api/client';
import type { ScriptStatus, VoiceMode } from '../api/types';
import type { TableScene } from '../lib/table';
import { formatDuration } from '../lib/text';

const MODE_LABEL: Record<VoiceMode, string> = {
  design: 'designed from description',
  clone: 'cloned',
  clone_transcript: 'cloned + transcript',
};

export function StatusPill({ status }: { status: ScriptStatus }) {
  return (
    <span className={`pill pill--${status}`}>
      {status === 'running' && <span className="spinner spinner--tiny" aria-hidden="true" />}
      {status}
    </span>
  );
}

interface Props {
  scenes: TableScene[];
  /** Set when the table shows a job: rows can be played, downloaded and generated again. */
  jobId?: string;
  onRegenerate?: (output: string) => void;
}

/** Results grouped by scene (spec 2.3 D3, D6, D7): playable and downloadable once done. */
export function ResultsTable({ scenes, jobId, onRegenerate }: Props) {
  return (
    <section className="card">
      <h2 className="card__title">Results</h2>
      {scenes.map((sp, i) => (
        <div key={`${sp.scene}-${i}`} className="speaker-group">
          <div className="speaker-group__head">
            <h3>
              {sp.scene}/{' '}
              <span className="muted small">
                {sp.counts.done} / {sp.counts.total} done
                {sp.counts.error > 0 && ` · ${sp.counts.error} error`}
              </span>
            </h3>
            <span className="muted small">
              speaker <code>{sp.speaker_id}</code>
            </span>
            {sp.description && (
              <span className="muted" lang="km">
                {sp.description}
              </span>
            )}
          </div>
          <div className="table-wrap">
            <table className="table table--results">
              <thead>
                <tr>
                  <th>Output</th>
                  <th>Text</th>
                  <th>Status</th>
                  <th>Audio</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {sp.scripts.map((sc) => {
                  const busy = sc.status === 'pending' || sc.status === 'running';
                  return (
                    <tr key={sc.output} className={`row--${sc.status}`}>
                      <td className="mono nowrap">{sc.output}</td>
                      <td lang="km" className="cell-text">
                        {sc.text}
                      </td>
                      <td className="cell-status">
                        <StatusPill status={sc.status} />
                        {sc.mode && <div className="muted small">{MODE_LABEL[sc.mode]}</div>}
                        {sc.error && <div className="error-text small">{sc.error}</div>}
                      </td>
                      <td className="cell-audio">
                        {jobId && sc.status === 'done' ? (
                          <>
                            <audio
                              controls
                              preload="none"
                              src={fileUrl(jobId, sc.output, sc.attempts)}
                            />
                            {sc.duration_sec !== null && (
                              <div className="muted small">{formatDuration(sc.duration_sec)}</div>
                            )}
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="cell-actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={!onRegenerate || busy}
                          onClick={() => onRegenerate?.(sc.output)}
                          title={
                            onRegenerate
                              ? sc.attempts > 0
                                ? `Generate again (attempt ${sc.attempts + 1})`
                                : 'Generate'
                              : 'Press Generate all first'
                          }
                        >
                          Generate
                        </button>
                        {jobId && sc.status === 'done' ? (
                          <a
                            className="btn btn--ghost btn--sm"
                            href={fileUrl(jobId, sc.output, sc.attempts)}
                            download={sc.output}
                          >
                            Download
                          </a>
                        ) : (
                          <button type="button" className="btn btn--ghost btn--sm" disabled>
                            Download
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}
