// Batch JSON: JSONC parsing and validation (spec 5.4).
// Format: an array of scenes {"scene", "description", "speaker", "seed", "scripts"};
// "scene" is the folder name, "speaker" the id of a saved reference voice.
// Mirrors backend/validation.py; both are tested against tests/validation_cases.json,
// so the browser and the server give the same messages, word for word.

import {
  hasInvisible,
  MAX_NAME_CHARS,
  MAX_OUTPUT_BYTES,
  MAX_OUTPUT_CHARS,
  NAME_RE,
  nfc,
  OUTPUT_RE,
  utf8Bytes,
} from './names';

export const MAX_SEED = 2147483647;
export const MAX_DESCRIPTION_CHARS = 300;
const SCENE_KEYS = ['scene', 'description', 'speaker', 'seed', 'scripts'];
const SCRIPT_KEYS = ['text', 'output'];

export interface BatchScript {
  text: string;
  output: string;
}

/** One scene: a folder in the ZIP ("scene"), a voice ("speaker" = saved sample id). */
export interface BatchScene {
  scene: string;
  description: string | null;
  speaker: string | null;
  /** The voice id used: "speaker", or auto_<scene> / auto_<scene>_2 … (spec 5.3). */
  speaker_id: string;
  seed: number | null;
  scripts: BatchScript[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** The normalized batch; only set when there are no errors. */
  scenes: BatchScene[] | null;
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
/** Names are compared and stored in Unicode NFC (same Khmer name, one folder). */
const norm = (v: unknown): unknown => (isStr(v) ? nfc(v) : v);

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
    scenes: null,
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
    err('The JSON must be an array of scenes: [ { "scene": ..., "scripts": [...] } ]');
    return;
  }
  if (data.length === 0) {
    err('The array is empty: add at least one scene');
    return;
  }

  const scenes: BatchScene[] = [];
  const seenScenes = new Map<string, string>(); // lower-case name -> first spelling
  const autoIds = new Map<string, string>(); // lower-case automatic speaker id -> where
  const autoCount = new Map<string, number>(); // lower-case scene -> entries without "speaker"

  // A scene may appear in several entries (e.g. one per speaker); they share one folder.
  // Messages then say "market #2" for the second "market" entry.
  const sceneTotal = new Map<string, number>();
  for (const sp of data) {
    const nm = isObj(sp) ? norm(sp.scene) : undefined;
    if (isStr(nm) && nm.trim())
      sceneTotal.set(nm.toLowerCase(), (sceneTotal.get(nm.toLowerCase()) ?? 0) + 1);
  }
  const sceneSeen = new Map<string, number>();
  const seenOutputs = new Map<string, string>();
  let total = 0;

  data.forEach((sp: unknown, si: number) => {
    const name = isObj(sp) ? norm(sp.scene) : undefined;
    let sw = `scene #${si + 1}`;
    if (isStr(name) && name.trim()) {
      const nth = (sceneSeen.get(name.toLowerCase()) ?? 0) + 1;
      sceneSeen.set(name.toLowerCase(), nth);
      sw = (sceneTotal.get(name.toLowerCase()) ?? 0) > 1 ? `${name} #${nth}` : name;
    }
    if (!isObj(sp)) {
      err(`${sw}: must be an object`);
      return;
    }
    if ('sample' in sp) {
      // Before December 2026 the keys were "speaker" (now "scene") and "sample" (now "speaker").
      const old = sp.speaker;
      const ow = isStr(old) && old.trim() && !('scene' in sp) ? old : sw;
      err(`${ow}: old format: rename "speaker" to "scene" and "sample" to "speaker"`);
      return;
    }

    let goodName = false;
    if (!('scene' in sp)) {
      const hint =
        'speaker' in sp ? ' (the old "speaker" key is now "scene"; "speaker" is the voice id)' : '';
      err(`${sw}: "scene" is missing${hint}`);
    } else if (!isStr(name)) err(`${sw}: "scene" must be text`);
    else if (!name.trim()) err(`${sw}: "scene" is empty`);
    else if (len(name) > MAX_NAME_CHARS)
      err(`${sw}: "scene" is longer than ${MAX_NAME_CHARS} characters`);
    else if (hasInvisible(name))
      err(`${sw}: "scene" contains an invisible character (e.g. a zero-width space): retype it`);
    else if (!NAME_RE.test(name))
      err(
        `${sw}: "scene" may only use Latin or Khmer letters, digits, _ or - (no spaces; it is a folder name)`,
      );
    else {
      const key = name.toLowerCase();
      if (!seenScenes.has(key)) seenScenes.set(key, name);
      const first = seenScenes.get(key) as string;
      if (first !== name)
        err(`${sw}: "scene" must be spelled exactly like "${first}" (same folder)`);
      else goodName = true;
    }

    for (const k of Object.keys(sp)) {
      if (!SCENE_KEYS.includes(k)) warn(`${sw}: unknown field "${k}" (ignored)`);
    }

    // speaker: the id of a saved reference voice
    let voice: unknown = norm(sp.speaker ?? null);
    let voiceOk = false;
    if (voice !== null) {
      if (!isStr(voice)) err(`${sw}: "speaker" must be text`);
      else if (!voice.trim()) voice = null;
      else if (hasInvisible(voice))
        err(
          `${sw}: "speaker" contains an invisible character (e.g. a zero-width space): retype it`,
        );
      else if (len(voice) > MAX_NAME_CHARS || !NAME_RE.test(voice))
        err(
          `${sw}: "speaker" may only use Latin or Khmer letters, digits, _ or - (no spaces, max ${MAX_NAME_CHARS} characters)`,
        );
      else voiceOk = true;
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

    // a voice is needed: uploaded speaker audio, or a description
    const hasAudio = voiceOk && samplesWithAudio.has(voice as string);
    if (!hasAudio && !descText && (voice === null || voiceOk)) {
      if (voice === null)
        err(`${sw}: no voice: add a "speaker" with uploaded audio, or a "description"`);
      else
        err(
          `${sw}: no voice: speaker "${voice as string}" has no uploaded audio and there is no description`,
        );
    }

    // The voice id: "speaker", or an automatic one per entry for voice design (spec 5.3):
    // auto_<scene> for the first entry of a scene without "speaker", then auto_<scene>_2, ...
    let speakerId: string | null = voiceOk ? (voice as string) : null;
    if (goodName && speakerId === null) {
      const n = name as string;
      const k = (autoCount.get(n.toLowerCase()) ?? 0) + 1;
      autoCount.set(n.toLowerCase(), k);
      speakerId = k === 1 ? `auto_${n}` : `auto_${n}_${k}`;
      const other = autoIds.get(speakerId.toLowerCase());
      if (other !== undefined)
        err(
          `${sw}: the automatic speaker id "${speakerId}" is also used by ${other}: add a "speaker"`,
        );
      else autoIds.set(speakerId.toLowerCase(), sw);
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
      const out = isObj(sc) ? norm(sc.output) : undefined;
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
      else if (utf8Bytes(out) > MAX_OUTPUT_BYTES)
        err(
          `${w}: "output" is too long for a file name (${utf8Bytes(out)} bytes in UTF-8, max ${MAX_OUTPUT_BYTES})`,
        );
      else if (hasInvisible(out))
        err(`${w}: "output" contains an invisible character (e.g. a zero-width space): retype it`);
      else if (!OUTPUT_RE.test(out))
        err(
          `${w}: "output" may only use Latin or Khmer letters, digits, _ - and . (no spaces or folders)`,
        );
      else if (out.includes('..')) err(`${w}: "output" must not contain ".."`);
      else if (!out.toLowerCase().endsWith('.wav')) err(`${w}: "output" must end with .wav`);
      else if (len(out) === 4) err(`${w}: "output" needs a name before .wav`);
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
      scenes.push({
        scene: name as string,
        description: descText || null,
        speaker: voiceOk ? (voice as string) : null,
        speaker_id: speakerId as string,
        seed: seed as number | null,
        scripts: normScripts,
      });
    }
  });

  res.script_count = total;
  if (total > maxScripts) err(`Too many scripts: ${total} (max ${maxScripts})`);
  if (res.errors.length === 0) res.scenes = scenes;
}

/** The voice id an entry uses (set by validation): "speaker", or auto_<scene>[_N] (spec 5.3). */
export function effectiveSpeakerId(sp: Pick<BatchScene, 'speaker_id'>): string {
  return sp.speaker_id;
}

/**
 * Entries with usable scene names, read leniently from JSON that may still have errors.
 * The Speakers panel uses this so "no voice" errors can be fixed by uploading a voice.
 */
export function partialScenes(text: string): BatchScene[] {
  let data: unknown;
  try {
    data = parseJsonc(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: BatchScene[] = [];
  const spelling = new Map<string, string>();
  const autoCount = new Map<string, number>();
  for (const raw of data) {
    if (!isObj(raw) || 'sample' in raw) continue; // old format: fix the JSON first
    const scene = norm(raw.scene);
    const speaker = norm(raw.speaker);
    if (!isStr(scene) || !NAME_RE.test(scene) || len(scene) > MAX_NAME_CHARS) continue;
    const key = scene.toLowerCase();
    if (!spelling.has(key)) spelling.set(key, scene);
    if (spelling.get(key) !== scene) continue; // spelled differently: fix the JSON first
    const voice =
      isStr(speaker) && NAME_RE.test(speaker.trim()) && len(speaker) <= MAX_NAME_CHARS
        ? speaker.trim()
        : null;
    if (isStr(speaker) && speaker.trim() && voice === null) continue; // invalid id
    let speakerId = voice;
    if (speakerId === null) {
      const n = (autoCount.get(key) ?? 0) + 1;
      autoCount.set(key, n);
      speakerId = n === 1 ? `auto_${scene}` : `auto_${scene}_${n}`;
    }
    out.push({
      scene,
      description: isStr(raw.description) && raw.description.trim() ? raw.description.trim() : null,
      speaker: voice,
      speaker_id: speakerId,
      seed: null,
      scripts: [],
    });
  }
  return out;
}
