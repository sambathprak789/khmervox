import type { Job } from '../api/types';

interface Props {
  job: Job;
  onCancel: () => void;
}

/** Overall progress bar + per-scene counts (spec 2.3 D5). */
export function JobProgress({ job, onCancel }: Props) {
  const { counts } = job;
  // Scenes with several entries (one per speaker) also show which speaker.
  const repeated = new Set(
    job.scenes.map((s) => s.scene).filter((n, i, all) => all.indexOf(n) !== i),
  );
  const active = job.status !== 'finished';
  const label =
    job.status === 'queued' ? 'Queued' : job.status === 'running' ? 'Generating' : 'Finished';
  return (
    <div className="job">
      <div className="job__head">
        <strong>
          {label} · {job.progress}%
        </strong>
        <span className="muted mono small">job {job.job_id}</span>
        {active && (
          <button
            type="button"
            className="btn btn--ghost btn--sm btn--danger-text"
            onClick={onCancel}
          >
            Cancel job
          </button>
        )}
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={job.progress}
      >
        <div
          className="progress__done"
          style={{ width: `${(100 * counts.done) / counts.total}%` }}
        />
        <div
          className="progress__error"
          style={{ width: `${(100 * counts.error) / counts.total}%` }}
        />
      </div>
      <div className="job__counts small">
        <span className="c-done">{counts.done} done</span>
        <span className="c-error">{counts.error} error</span>
        <span className="c-running">{counts.running} running</span>
        <span className="c-pending">{counts.pending} pending</span>
        <span className="muted">of {counts.total}</span>
      </div>
      <div className="job__speakers small">
        {job.scenes.map((sp, i) => (
          <span key={`${sp.scene}-${i}`}>
            <b>{sp.scene}</b>
            {repeated.has(sp.scene) && <span className="muted"> · {sp.speaker_id}</span>}{' '}
            {sp.counts.done}/{sp.counts.total}
            {sp.counts.error > 0 && <span className="c-error"> ({sp.counts.error} error)</span>}
          </span>
        ))}
      </div>
    </div>
  );
}
