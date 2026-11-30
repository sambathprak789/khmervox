import type { ScriptStatus } from '../api/types';
import type { BatchSpeaker } from '../lib/batch';

interface Props {
  speakers: BatchSpeaker[];
}

export function StatusPill({ status }: { status: ScriptStatus }) {
  return <span className={`pill pill--${status}`}>{status}</span>;
}

/**
 * Results, grouped by speaker (spec 2.3 D3). In Milestone 4 every row is "pending";
 * generation, players and downloads are wired up in Milestones 5 and 6.
 */
export function ResultsTable({ speakers }: Props) {
  return (
    <section className="card">
      <h2 className="card__title">Results</h2>
      {speakers.map((sp) => (
        <div key={sp.speaker} className="speaker-group">
          <div className="speaker-group__head">
            <h3>
              {sp.speaker}/ <span className="muted small">0 / {sp.scripts.length} done</span>
            </h3>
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
                {sp.scripts.map((sc) => (
                  <tr key={sc.output}>
                    <td className="mono nowrap">{sc.output}</td>
                    <td lang="km" className="cell-text">
                      {sc.text}
                    </td>
                    <td>
                      <StatusPill status="pending" />
                    </td>
                    <td className="muted">—</td>
                    <td className="cell-actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled
                        title="Milestone 5"
                      >
                        Generate
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled
                        title="Milestone 6"
                      >
                        Download
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </section>
  );
}
