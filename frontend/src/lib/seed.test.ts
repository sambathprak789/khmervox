import { describe, expect, it } from 'vitest';
import { MAX_SEED } from '../api/types';
import { parseSeed, randomSeed } from './seed';

describe('parseSeed', () => {
  it('accepts empty (random) and whole numbers', () => {
    expect(parseSeed('')).toEqual({ seed: null, valid: true });
    expect(parseSeed(' 42 ')).toEqual({ seed: 42, valid: true });
    expect(parseSeed(String(MAX_SEED))).toEqual({ seed: MAX_SEED, valid: true });
  });
  it('rejects other input', () => {
    for (const bad of ['-1', '1.5', 'abc', String(MAX_SEED + 1)]) {
      expect(parseSeed(bad).valid).toBe(false);
    }
  });
});

describe('randomSeed', () => {
  it('stays in range', () => {
    for (let i = 0; i < 50; i++) {
      const s = randomSeed();
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(MAX_SEED);
    }
  });
});
