import type { Sample } from '../api/types';
import { effectiveSpeakerId, type BatchScene } from './batch';

/** One voice of the batch: a "speaker" id (a saved sample) and the scenes that use it. */
export interface SpeakerRow {
  id: string;
  /** true when the JSON has no "speaker" for these scenes (auto_<scene>, spec 5.3). */
  auto: boolean;
  scenes: BatchScene[];
  uploaded: Sample | null;
  status: 'uploaded' | 'description' | 'missing';
}

/** One row per unique speaker id in the batch (spec 2.3 D3). */
export function speakerRows(scenes: BatchScene[], saved: Sample[]): SpeakerRow[] {
  const byId = new Map<string, SpeakerRow>();
  for (const sc of scenes) {
    const id = effectiveSpeakerId(sc);
    let row = byId.get(id);
    if (!row) {
      const uploaded = saved.find((s) => s.id === id) ?? null;
      row = { id, auto: sc.speaker === null, scenes: [], uploaded, status: 'missing' };
      byId.set(id, row);
    }
    row.scenes.push(sc);
  }
  for (const row of byId.values()) {
    row.status = row.uploaded
      ? 'uploaded'
      : row.scenes.every((s) => s.description)
        ? 'description'
        : 'missing';
  }
  return [...byId.values()];
}
