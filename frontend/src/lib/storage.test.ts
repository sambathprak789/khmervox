import { beforeEach, describe, expect, it } from 'vitest';
import { clearStored, loadStored, saveStored } from './storage';

beforeEach(() => localStorage.clear());

describe('storage', () => {
  it('saves, loads and removes', () => {
    saveStored('khmervox.a', 'សួស្ដី');
    expect(loadStored('khmervox.a')).toBe('សួស្ដី');
    saveStored('khmervox.a', null);
    expect(loadStored('khmervox.a')).toBeNull();
  });

  it('clears one tab by prefix only', () => {
    saveStored('khmervox.batch.json', '[]');
    saveStored('khmervox.batch.view', 'job');
    saveStored('khmervox.tts.text', 'x');
    clearStored('khmervox.batch.');
    expect(loadStored('khmervox.batch.json')).toBeNull();
    expect(loadStored('khmervox.batch.view')).toBeNull();
    expect(loadStored('khmervox.tts.text')).toBe('x');
  });
});
