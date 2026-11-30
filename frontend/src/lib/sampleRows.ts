import type { Sample } from '../api/types';
import { effectiveSampleId, type BatchSpeaker } from './batch';

export interface SampleRow {
  id: string;
  /** true when the JSON has no "sample" for these speakers (auto_<speaker>, spec 5.3). */
  auto: boolean;
  speakers: BatchSpeaker[];
  uploaded: Sample | null;
  status: 'uploaded' | 'description' | 'missing';
}

/** One row per unique sample id in the batch (spec 2.3 D3). */
export function sampleRows(speakers: BatchSpeaker[], saved: Sample[]): SampleRow[] {
  const byId = new Map<string, SampleRow>();
  for (const sp of speakers) {
    const id = effectiveSampleId(sp);
    let row = byId.get(id);
    if (!row) {
      const uploaded = saved.find((s) => s.id === id) ?? null;
      row = { id, auto: sp.sample === null, speakers: [], uploaded, status: 'missing' };
      byId.set(id, row);
    }
    row.speakers.push(sp);
  }
  for (const row of byId.values()) {
    row.status = row.uploaded
      ? 'uploaded'
      : row.speakers.every((s) => s.description)
        ? 'description'
        : 'missing';
  }
  return [...byId.values()];
}
