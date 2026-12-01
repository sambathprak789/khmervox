import type { Counts, Job, Script } from '../api/types';
import type { BatchScene } from './batch';

/** A scene as the table shows it: from a running/finished job, or a just-validated batch. */
export interface TableScene {
  scene: string;
  description: string | null;
  /** The voice id this scene uses (its "speaker", or auto_<scene>). */
  speaker_id: string;
  counts: Counts;
  scripts: Script[];
}

export function fromBatch(scenes: BatchScene[]): TableScene[] {
  return scenes.map((sp) => ({
    scene: sp.scene,
    description: sp.description,
    speaker_id: sp.speaker ?? `auto_${sp.scene}`,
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

export function fromJob(job: Job): TableScene[] {
  return job.scenes;
}
