import { describe, expect, it } from 'vitest';
import { DEFAULT_TAB, tabFromHash } from './tabs';

describe('tabFromHash', () => {
  it('reads known tabs', () => {
    expect(tabFromHash('#tts')).toBe('tts');
    expect(tabFromHash('#clone')).toBe('clone');
    expect(tabFromHash('#batch')).toBe('batch');
  });

  it('ignores case and surrounding space', () => {
    expect(tabFromHash('#BATCH ')).toBe('batch');
  });

  it('falls back to the default tab', () => {
    expect(tabFromHash('')).toBe(DEFAULT_TAB);
    expect(tabFromHash('#nope')).toBe(DEFAULT_TAB);
  });
});
