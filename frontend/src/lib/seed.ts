import { MAX_SEED } from '../api/types';

export const DEFAULT_SEED = 42;

/** Seed from the input box: "" means none (a new random voice each time). */
export function parseSeed(raw: string): { seed: number | null; valid: boolean } {
  const s = raw.trim();
  if (s === '') return { seed: null, valid: true };
  if (!/^\d+$/.test(s)) return { seed: null, valid: false };
  const n = Number(s);
  return n <= MAX_SEED ? { seed: n, valid: true } : { seed: null, valid: false };
}

export function randomSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % (MAX_SEED + 1);
}
