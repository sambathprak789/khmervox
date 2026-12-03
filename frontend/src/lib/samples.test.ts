import { describe, expect, it } from 'vitest';
import type { Sample } from '../api/types';
import { isValidSampleId, nextSampleId } from './samples';

const s = (id: string): Sample => ({
  id,
  transcript: null,
  duration_sec: 5,
  warning: null,
  uploaded_at: '2026-11-30T00:00:00+00:00',
  source: 'upload',
});

describe('sample ids', () => {
  it('matches the backend rule', () => {
    expect(isValidSampleId('voice_1')).toBe(true);
    expect(isValidSampleId('A-b_9')).toBe(true);
    expect(isValidSampleId('សុខា_១')).toBe(true);
    for (const bad of ['', 'a/b', '../x', 'voice 1', 'សុ ខា', 'សុខា។', 'សុ\u200bខា', 'x'.repeat(65)]) {
      expect(isValidSampleId(bad)).toBe(false);
    }
  });

  it('suggests the first free voice_N', () => {
    expect(nextSampleId([])).toBe('voice_1');
    expect(nextSampleId([s('voice_1'), s('voice_3')])).toBe('voice_2');
  });
});
