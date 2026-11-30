// Batch JSON: JSONC parsing and validation (spec 5.4).
// Mirrors backend/validation.py; both are tested against tests/validation_cases.json,
// so the browser and the server give the same messages, word for word.

export const MAX_SEED = 2147483647;
export const MAX_DESCRIPTION_CHARS = 300;
export const MAX_NAME_CHARS = 64;
export const MAX_OUTPUT_CHARS = 128;

const NAME_RE = /^[A-Za-z0-9_-]+$/;
const OUTPUT_RE = /^[A-Za-z0-9_.-]+$/;
const SPEAKER_KEYS = ['speaker', 'description', 'sample', 'seed', 'scripts'];
const SCRIPT_KEYS = ['text', 'output'];

export interface BatchScript {
  text: string;
  output: string;
}

export interface BatchSpeaker {
  speaker: string;
  description: string | null;
  sample: string | null;
  seed: number | null;
  scripts: BatchScript[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** The normalized batch; only set when there are no errors. */
  speakers: BatchSpeaker[] | null;
  script_count: number;
}

/** Code points, like Python's len(). */
const len = (s: string) => Array.from(s).length;

/**
 * Remove // and /* *\/ comments and trailing commas, leaving strings untouched.
 * Removed characters become spaces (newlines are kept).
 */
export function stripJsonc(text: string): string {
  const out: string[] = [];
  const n = text.length;
  let i = 0;
  let inString = false;
  let pendingComma: number | null = null;
  while (i < n) {
    const c = text[i];
    if (inString) {
      out.push(c);
      if (c === '\\' && i + 1 < n) {
        out.push(text[i + 1]);
        i += 2;
        continue;
      }
      if (c === '"') inString = false;
      i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      let end = text.indexOf('*/', i + 2);
      end = end === -1 ? n : end + 2;
      for (; i < end; i++) out.push(text[i] === '\n' ? '\n' : ' ');
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      out.push(c);
      i++;
      continue;
    }
    if ((c === ']' || c === '}') && pendingComma !== null) out[pendingComma] = ' ';
    pendingComma = c === ',' ? out.length : null;
    if (c === '"') inString = true;
    out.push(c);
    i++;
  }
  return out.join('');
}

export function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(stripJsonc(text.replace(/^\uFEFF/, '')));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON: ${msg}`, { cause: err });
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

export function validateBatch(
  text: string,
  samplesWithAudio: ReadonlySet<string>,
  maxScripts = 5000,
  maxTextChars = 1000,
): ValidationResult {
  const res: ValidationResult = {
    ok: false,
    errors: [],
    warnings: [],
    speakers: null,
    script_count: 0,
  };
  let data: unknown;
  try {
    data = parseJsonc(text);
  } catch (err) {
    res.errors.push((err as Error).message);
    return res;
  }
  validateData(data, samplesWithAudio, maxScripts, maxTextChars, res);
  res.ok = res.errors.length === 0;
  return res;
}

function validateData(
  data: unknown,
  samplesWithAudio: ReadonlySet<string>,
  maxScripts: number,
  maxTextChars: number,
  res: ValidationResult,
): void {
  const err = (m: string) => res.errors.push(m);
  const warn = (m: string) => res.warnings.push(m);
  if (!Array.isArray(data)) {
    err('The JSON must be an array of speakers: [ { "speaker": ..., "scripts": [...] } ]');
    return;
  }
  if (data.length === 0) {
    err('The array is empty: add at least one speaker');
    return;
  }

  const speakers: BatchSpeaker[] = [];
  const seenSpeakers = new Map<string, string>();
  const seenOutputs = new Map<string, string>();
  let total = 0;

  data.forEach((sp: unknown, si: number) => {
    const name = isObj(sp) ? sp.speaker : undefined;
    const sw = isStr(name) && name.trim() ? name : `speaker #${si + 1}`;
    if (!isObj(sp)) {
      err(`${sw}: must be an object`);
      return;
    }

    let goodName = false;
    if (!('speaker' in sp)) err(`${sw}: "speaker" is missing`);
    else if (!isStr(name)) err(`${sw}: "speaker" must be text`);
    else if (!name.trim()) err(`${sw}: "speaker" is empty`);
    else if (len(name) > MAX_NAME_CHARS)
      err(`${sw}: "speaker" is longer than ${MAX_NAME_CHARS} characters`);
    else if (!NAME_RE.test(name))
      err(`${sw}: "speaker" may only use letters, digits, _ or - (it is a folder name)`);
    else {
      goodName = true;
      const key = name.toLowerCase();
      const prev = seenSpeakers.get(key);
      if (prev !== undefined) err(`${sw}: duplicate speaker name (also ${prev})`);
      else seenSpeakers.set(key, `speaker #${si + 1}`);
    }

    for (const k of Object.keys(sp)) {
      if (!SPEAKER_KEYS.includes(k)) warn(`${sw}: unknown field "${k}" (ignored)`);
    }

    // sample
    let sample: unknown = sp.sample ?? null;
    let sampleOk = false;
    if (sample !== null) {
      if (!isStr(sample)) err(`${sw}: "sample" must be text`);
      else if (!sample.trim()) sample = null;
      else if (len(sample) > MAX_NAME_CHARS || !NAME_RE.test(sample))
        err(
          `${sw}: "sample" may only use letters, digits, _ or - (max ${MAX_NAME_CHARS} characters)`,
        );
      else sampleOk = true;
    }

    // description
    const desc = sp.description ?? null;
    let descText = '';
    if (desc !== null) {
      if (!isStr(desc)) err(`${sw}: "description" must be text`);
      else {
        descText = desc.trim();
        if (len(descText) > MAX_DESCRIPTION_CHARS)
          err(
            `${sw}: "description" is too long (${len(descText)} characters, max ${MAX_DESCRIPTION_CHARS})`,
          );
      }
    }

    // seed
    let seed: unknown = sp.seed ?? null;
    if (
      seed !== null &&
      !(typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED)
    ) {
      err(`${sw}: "seed" must be a whole number from 0 to ${MAX_SEED}`);
      seed = null;
    }

    // a voice is needed: uploaded sample audio, or a description
    const hasAudio = sampleOk && samplesWithAudio.has(sample as string);
    if (!hasAudio && !descText && (sample === null || sampleOk)) {
      if (sample === null)
        err(`${sw}: no voice: add a "sample" with uploaded audio, or a "description"`);
      else
        err(
          `${sw}: no voice: sample "${sample as string}" has no uploaded audio and there is no description`,
        );
    }

    // scripts
    let scripts: unknown[] = [];
    const normScripts: BatchScript[] = [];
    if (!('scripts' in sp)) err(`${sw}: "scripts" is missing`);
    else if (!Array.isArray(sp.scripts)) err(`${sw}: "scripts" must be a list`);
    else {
      scripts = sp.scripts;
      if (scripts.length === 0) err(`${sw}: "scripts" is empty`);
    }

    scripts.forEach((sc: unknown, ki: number) => {
      const out = isObj(sc) ? sc.output : undefined;
      const w = `${sw} › script ${ki + 1}` + (isStr(out) && out ? ` (${out})` : '');
      total++;
      if (!isObj(sc)) {
        err(`${w}: must be an object`);
        return;
      }
      for (const k of Object.keys(sc)) {
        if (!SCRIPT_KEYS.includes(k)) warn(`${w}: unknown field "${k}" (ignored)`);
      }

      const text = sc.text;
      if (!('text' in sc)) err(`${w}: "text" is missing`);
      else if (!isStr(text)) err(`${w}: "text" must be text`);
      else if (!text.trim()) err(`${w}: "text" is empty`);
      else if (len(text.trim()) > maxTextChars)
        err(`${w}: "text" is too long (${len(text.trim())} characters, max ${maxTextChars})`);

      if (!('output' in sc)) err(`${w}: "output" is missing`);
      else if (!isStr(out)) err(`${w}: "output" must be text`);
      else if (!out) err(`${w}: "output" is empty`);
      else if (len(out) > MAX_OUTPUT_CHARS)
        err(`${w}: "output" is longer than ${MAX_OUTPUT_CHARS} characters`);
      else if (!OUTPUT_RE.test(out))
        err(`${w}: "output" may only use letters, digits, _ - and . (no folders)`);
      else if (out.includes('..')) err(`${w}: "output" must not contain ".."`);
      else if (!out.toLowerCase().endsWith('.wav')) err(`${w}: "output" must end with .wav`);
      else if (out.length === 4) err(`${w}: "output" needs a name before .wav`);
      else {
        const key = out.toLowerCase();
        const prev = seenOutputs.get(key);
        if (prev !== undefined) err(`${w}: duplicate output (also ${prev})`);
        else {
          seenOutputs.set(key, w);
          if (isStr(text)) normScripts.push({ text: text.trim(), output: out });
        }
      }
    });

    if (goodName) {
      speakers.push({
        speaker: name as string,
        description: descText || null,
        sample: sampleOk ? (sample as string) : null,
        seed: seed as number | null,
        scripts: normScripts,
      });
    }
  });

  res.script_count = total;
  if (total > maxScripts) err(`Too many scripts: ${total} (max ${maxScripts})`);
  if (res.errors.length === 0) res.speakers = speakers;
}

/** The sample id a speaker uses: its "sample", or auto_<speaker> for voice design (spec 5.3). */
export function effectiveSampleId(sp: Pick<BatchSpeaker, 'speaker' | 'sample'>): string {
  return sp.sample ?? `auto_${sp.speaker}`;
}

/**
 * Speakers with usable names, read leniently from JSON that may still have errors.
 * The Samples panel uses this so "no voice" errors can be fixed by uploading a sample.
 */
export function partialSpeakers(text: string): BatchSpeaker[] {
  let data: unknown;
  try {
    data = parseJsonc(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: BatchSpeaker[] = [];
  const seen = new Set<string>();
  for (const sp of data) {
    if (!isObj(sp) || !isStr(sp.speaker) || !NAME_RE.test(sp.speaker)) continue;
    if (len(sp.speaker) > MAX_NAME_CHARS || seen.has(sp.speaker.toLowerCase())) continue;
    seen.add(sp.speaker.toLowerCase());
    const sample =
      isStr(sp.sample) && NAME_RE.test(sp.sample.trim()) && len(sp.sample) <= MAX_NAME_CHARS
        ? sp.sample.trim()
        : null;
    if (isStr(sp.sample) && sp.sample.trim() && sample === null) continue; // invalid id: fix the JSON first
    out.push({
      speaker: sp.speaker,
      description: isStr(sp.description) && sp.description.trim() ? sp.description.trim() : null,
      sample,
      seed: null,
      scripts: [],
    });
  }
  return out;
}
