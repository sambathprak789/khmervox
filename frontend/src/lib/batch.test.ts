// Runs the shared cases that backend/tests/test_validation.py also runs.
import { describe, expect, it } from 'vitest';
import cases from '../../../tests/validation_cases.json';
import example from '../../../examples/batch.example.jsonc?raw';
import { effectiveSampleId, partialSpeakers, stripJsonc, validateBatch } from './batch';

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
  speakers?: unknown;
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
      if (c.ok) expect(r.speakers).toEqual(c.speakers);
      else expect(r.speakers).toBeNull();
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

  it('effectiveSampleId', () => {
    expect(effectiveSampleId({ speaker: 'male', sample: 'voice_1' })).toBe('voice_1');
    expect(effectiveSampleId({ speaker: 'male', sample: null })).toBe('auto_male');
  });
});

describe('partialSpeakers', () => {
  it('reads speakers from JSON that still has errors', () => {
    const text =
      '[{"speaker":"male","sample":"voice_1","scripts":[{"text":"","output":"x"}]},' +
      '{"speaker":"bad name","sample":"v"},{"speaker":"kid","description":" k "},{"speaker":"f","sample":"a/b"}]';
    expect(partialSpeakers(text).map((s) => [s.speaker, s.sample, s.description])).toEqual([
      ['male', 'voice_1', null],
      ['kid', null, 'k'],
    ]);
    expect(partialSpeakers('[oops')).toEqual([]);
  });
});
