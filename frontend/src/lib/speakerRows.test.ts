import { describe, expect, it } from 'vitest';
import type { Sample } from '../api/types';
import type { BatchScene } from './batch';
import { speakerRows } from './speakerRows';

const sc = (scene: string, speaker: string | null, description: string | null): BatchScene => ({
  scene,
  speaker,
  speaker_id: speaker ?? `auto_${scene}`,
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

describe('speakerRows', () => {
  it('groups scenes by speaker id and sets the status', () => {
    const rows = speakerRows(
      [
        sc('male', 'voice_1', 'm'),
        sc('boy', 'voice_1', null),
        sc('female', 'voice_2', 'f'),
        sc('kid', null, 'k'),
      ],
      [saved('voice_1')],
    );
    expect(rows.map((r) => [r.id, r.status, r.auto, r.scenes.map((s) => s.scene)])).toEqual([
      ['voice_1', 'uploaded', false, ['male', 'boy']],
      ['voice_2', 'description', false, ['female']],
      ['auto_kid', 'description', true, ['kid']],
    ]);
  });

  it('is missing without audio or description', () => {
    expect(speakerRows([sc('m', 'voice_9', null)], [])[0].status).toBe('missing');
  });
});
