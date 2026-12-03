import { describe, expect, it } from 'vitest';
import { validateBatch } from './batch';
import { buildConversation } from './conversation';
import { fromBatch } from './table';

const BATCH = `[
  { "scene": "ឈុតទី៥", "speaker": "តាមាស", "description": "a",
    "scripts": [ { "text": "១", "output": "s05_0001.wav" }, { "text": "៣", "output": "s05_0003.wav" } ] },
  { "scene": "ឈុតទី៥", "speaker": "ក្រពើ", "description": "b",
    "scripts": [ { "text": "១០", "output": "s05_0010.wav" }, { "text": "២", "output": "s05_0002.wav" } ] },
  { "scene": "ឈុតទី៦", "speaker": "ក្រពើ", "description": "b",
    "scripts": [ { "text": "x", "output": "s06_0001.wav" } ] },
]`;

describe('buildConversation', () => {
  const v = validateBatch(BATCH, new Set(), 5000, 1000);
  const conv = buildConversation(fromBatch(v.scenes ?? []));

  it('merges the speakers of a scene in story order', () => {
    expect(conv.scenes.map((s) => s.scene)).toEqual(['ឈុតទី៥', 'ឈុតទី៦']);
    expect(conv.scenes[0].lines.map((l) => [l.speaker, l.text])).toEqual([
      ['តាមាស', '១'],
      ['ក្រពើ', '២'],
      ['តាមាស', '៣'],
      ['ក្រពើ', '១០'], // 0010 after 0003: numbers compare as numbers
    ]);
  });

  it('gives each speaker one colour in every scene', () => {
    expect(conv.speakers).toEqual(['តាមាស', 'ក្រពើ']);
    expect(conv.scenes[0].lines.map((l) => l.color)).toEqual([0, 1, 0, 1]);
    expect(conv.scenes[1].lines[0].color).toBe(1);
  });

  it('is empty for no scenes', () => {
    expect(buildConversation([]).scenes).toEqual([]);
  });
});
