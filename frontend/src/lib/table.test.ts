import { describe, expect, it } from 'vitest';
import { fromBatch } from './table';

describe('fromBatch', () => {
  it('shows a validated batch as all pending', () => {
    const [sp] = fromBatch([
      {
        scene: 'male',
        description: 'd',
        speaker: 'voice_1',
        speaker_id: 'voice_1',
        seed: null,
        scripts: [
          { text: 'a', output: 'm_1.wav' },
          { text: 'b', output: 'm_2.wav' },
        ],
      },
    ]);
    expect(sp.speaker_id).toBe('voice_1');
    expect(sp.counts).toEqual({ pending: 2, running: 0, done: 0, error: 0, total: 2 });
    expect(sp.scripts.map((s) => [s.output, s.status, s.attempts])).toEqual([
      ['m_1.wav', 'pending', 0],
      ['m_2.wav', 'pending', 0],
    ]);
  });
});
