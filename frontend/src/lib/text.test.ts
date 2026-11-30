import { describe, expect, it } from 'vitest';
import { charCount, formatDuration, textProblem } from './text';

describe('charCount', () => {
  it('counts code points like Python len()', () => {
    // Python: len("សួស្ដី") == 6
    expect(charCount('សួស្ដី')).toBe(6);
    expect(charCount('abc')).toBe(3);
    expect(charCount('😀')).toBe(1);
  });
});

describe('textProblem', () => {
  it('rejects empty and whitespace', () => {
    expect(textProblem('', 10)).toBe('empty');
    expect(textProblem('  \n', 10)).toBe('empty');
  });
  it('enforces the limit', () => {
    expect(textProblem('ក'.repeat(10), 10)).toBeNull();
    expect(textProblem('ក'.repeat(11), 10)).toBe('too_long');
  });
});

describe('formatDuration', () => {
  it('formats seconds and minutes', () => {
    expect(formatDuration(3.21)).toBe('3.2 s');
    expect(formatDuration(65)).toBe('1 min 05 s');
  });
});
