import type { Counts, Job, Script } from '../api/types';
import type { BatchSpeaker } from './batch';

/** A speaker as the table shows it: from a running/finished job, or a just-validated batch. */
export interface TableSpeaker {
  speaker: string;
  description: string | null;
  counts: Counts;
  scripts: Script[];
}

export function fromBatch(speakers: BatchSpeaker[]): TableSpeaker[] {
  return speakers.map((sp) => ({
    speaker: sp.speaker,
    description: sp.description,
    counts: { pending: sp.scripts.length, running: 0, done: 0, error: 0, total: sp.scripts.length },
    scripts: sp.scripts.map((sc) => ({
      output: sc.output,
      text: sc.text,
      status: 'pending',
      error: null,
      mode: null,
      duration_sec: null,
      attempts: 0,
      finished_at: null,
    })),
  }));
}

export function fromJob(job: Job): TableSpeaker[] {
  return job.speakers;
}
