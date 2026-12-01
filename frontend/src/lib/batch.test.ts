// Runs the shared cases that backend/tests/test_validation.py also runs.
import { describe, expect, it } from 'vitest';
import cases from '../../../tests/validation_cases.json';
import example from '../../../examples/batch.example.jsonc?raw';
import { effectiveSpeakerId, partialScenes, stripJsonc, validateBatch } from './batch';

interface Case {
  name: string;
  input: string;
  samples_with_audio: string[];
  max_scripts?: number;
  max_text_chars?: number;
  errors?: string[];
  error_prefix?: string;
  warnings: string[];
  ok: boolean;
  scenes?: unknown;
}

describe('shared validation cases', () => {
  for (const c of cases as Case[]) {
    it(c.name, () => {
      const r = validateBatch(
        c.input,
        new Set(c.samples_with_audio),
        c.max_scripts ?? 5000,
        c.max_text_chars ?? 1000,
      );
      if (c.error_prefix) {
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0].startsWith(c.error_prefix)).toBe(true);
      } else {
        expect(r.errors).toEqual(c.errors);
      }
      expect(r.warnings).toEqual(c.warnings);
      expect(r.ok).toBe(c.ok);
      if (c.ok) expect(r.scenes).toEqual(c.scenes);
      else expect(r.scenes).toBeNull();
    });
  }
});

describe('batch helpers', () => {
  it('the example file is valid', () => {
    const r = validateBatch(example, new Set());
    expect(r.ok).toBe(true);
    expect(r.script_count).toBe(3);
  });

  it('stripJsonc keeps line numbers', () => {
    const src = '[\n// c\n/* a\nb */ 1,\n]';
    const out = stripJsonc(src);
    expect(out.split('\n').length).toBe(src.split('\n').length);
    expect(JSON.parse(out)).toEqual([1]);
  });

  it('effectiveSpeakerId', () => {
    expect(effectiveSpeakerId({ speaker_id: 'voice_1' })).toBe('voice_1');
  });
});

describe('partialScenes', () => {
  it('reads scenes from JSON that still has errors', () => {
    const text =
      '[{"scene":"male","speaker":"voice_1","scripts":[{"text":"","output":"x"}]},' +
      '{"scene":"bad name","speaker":"v"},{"scene":"kid","description":" k "},{"scene":"f","speaker":"a/b"},' +
      '{"scene":"kid","description":"k2"},{"scene":"Kid"},{"speaker":"old","sample":"v"}]';
    expect(
      partialScenes(text).map((s) => [s.scene, s.speaker, s.speaker_id, s.description]),
    ).toEqual([
      ['male', 'voice_1', 'voice_1', null],
      ['kid', null, 'auto_kid', 'k'],
      ['kid', null, 'auto_kid_2', 'k2'],
    ]);
    expect(partialScenes('[oops')).toEqual([]);
  });
});
