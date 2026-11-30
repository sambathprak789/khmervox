import { describe, expect, it } from 'vitest';
import type { Sample } from '../api/types';
import type { BatchSpeaker } from './batch';
import { sampleRows } from './sampleRows';

const sp = (speaker: string, sample: string | null, description: string | null): BatchSpeaker => ({
  speaker,
  sample,
  description,
  seed: null,
  scripts: [],
});
const saved = (id: string): Sample => ({
  id,
  transcript: null,
  duration_sec: 5,
  warning: null,
  uploaded_at: 'x',
  source: 'upload',
});

describe('sampleRows', () => {
  it('groups speakers by sample id and sets the status', () => {
    const rows = sampleRows(
      [
        sp('male', 'voice_1', 'm'),
        sp('boy', 'voice_1', null),
        sp('female', 'voice_2', 'f'),
        sp('kid', null, 'k'),
      ],
      [saved('voice_1')],
    );
    expect(rows.map((r) => [r.id, r.status, r.auto, r.speakers.map((s) => s.speaker)])).toEqual([
      ['voice_1', 'uploaded', false, ['male', 'boy']],
      ['voice_2', 'description', false, ['female']],
      ['auto_kid', 'description', true, ['kid']],
    ]);
  });

  it('is missing without audio or description', () => {
    expect(sampleRows([sp('m', 'voice_9', null)], [])[0].status).toBe('missing');
  });
});
