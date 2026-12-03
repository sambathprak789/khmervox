// Screenplay text → batch JSON (the "Script → JSON" tab).
//
// Reads a story written like:
//
//   ឈុតទី ៥៖ ក្រពើក្បត់គុណ
//   ទីកន្លែង៖ មាត់ទន្លេ ពេលរសៀល
//   រូបភាព៖ ក្រពើខាំជើងតាមាស…
//   សំឡេង៖ ទឹកខ្ទាត «ឆ្វាក!»
//   តាមាស (ស្រែក)៖ «អូយ! ឯងធ្វើអីហ្នឹង?»
//   ក្រពើ (សើចក្នុងបំពង់ក)៖
//   «ហឹ ហឹ ហឹ… ខ្ញុំឃ្លានណាស់ លោកពូ។»
//
// - "ឈុតទី N៖ title" (or "Scene N: title") starts a scene; the folder is "ឈុតទីN".
// - "Name (direction)៖ «words»" is a line of dialogue; the words may continue on later lines
//   until the closing ». The direction in ( ) is not read aloud: it is kept as a comment.
// - Labels such as ទីកន្លែង / រូបភាព / សំឡេង are not characters: skipped, or read by the
//   narrator when that option is on (together with plain action lines).
// - Outputs are numbered in story order per scene (s05_0001.wav, s05_0002.wav, …), so sorting
//   the files by name plays the scene in order.

import { hasInvisible, isValidName, nfc } from './names';

export const DEFAULT_SKIP_LABELS =
  'ទីកន្លែង, រូបភាព, សំឡេង, សម្លេង, តន្ត្រី, ពេលវេលា, ចំណងជើង, Location, Visual, Sound, Music';
export const DEFAULT_NARRATOR = 'អ្នកនិទាន';
/** Labels read by the narrator when "narration" is on (other skipped labels stay silent). */
const NARRATION_LABELS = new Set(['រូបភាព', 'visual', 'ពិពណ៌នា', 'action']);

export interface ScreenplayOptions {
  /** Comma-separated labels that are not characters. */
  skipLabels: string;
  /** Read action lines (no speaker, or a រូបភាព line) with this narrator voice. */
  narration: boolean;
  narratorName: string;
  /** Prefix of the output files: "s" → s05_0001.wav. */
  outputPrefix: string;
  /** Keep (directions) and scene titles as // comments in the JSON. */
  comments: boolean;
}

export const DEFAULT_OPTIONS: ScreenplayOptions = {
  skipLabels: DEFAULT_SKIP_LABELS,
  narration: false,
  narratorName: DEFAULT_NARRATOR,
  outputPrefix: 's',
  comments: true,
};

export interface ParsedLine {
  speaker: string; // a valid name (spaces become _)
  text: string;
  direction: string | null;
  output: string;
  /** 1-based line in the input where it starts. */
  lineNo: number;
}

export interface ParsedScene {
  scene: string; // folder name, e.g. ឈុតទី៥
  title: string | null;
  number: number;
  lines: ParsedLine[];
}

export interface SkippedLine {
  lineNo: number;
  text: string;
  reason: string;
}

export interface ParseResult {
  scenes: ParsedScene[];
  /** Characters in order of first appearance (the narrator included when used). */
  speakers: string[];
  skipped: SkippedLine[];
  /** Problems the user should look at (e.g. a quote that never closes). */
  warnings: string[];
}

/** Voice settings for one character, applied to every scene they appear in. */
export interface SpeakerSettings {
  description: string;
  seed: string; // as typed; empty = none
}

const INVISIBLE_G = new RegExp('[\\u00AD\\u200B-\\u200D\\u2060\\uFEFF]', 'g');
const KHMER_DIGITS = '០១២៣៤៥៦៧៨៩';

/** "៥" or "05" → 5; null when there are no digits. */
export function readNumber(s: string): number | null {
  const ascii = Array.from(s)
    .map((c) => {
      const k = KHMER_DIGITS.indexOf(c);
      return k >= 0 ? String(k) : c;
    })
    .join('');
  return /^\d+$/.test(ascii) ? Number(ascii) : null;
}

/** A character name as a folder-safe id: spaces become _, invisible characters go. */
export function speakerId(name: string): string {
  return nfc(name).replace(INVISIBLE_G, '').trim().replace(/\s+/g, '_');
}

// Separators after a label: Khmer colon ៖ or ASCII / full-width colon.
const COLON = '[៖:：]';
const SCENE_RE = new RegExp(
  `^(?:ឈុត\\s*ទី|ឈុត|scene)\\s*([0-9០-៩]+)\\s*(?:${COLON}|[-–—.]|$)\\s*(.*)$`,
  'i',
);
// "Name (direction)៖ rest" — the name has no ( « " or colon in it, and is at most 40 chars.
const LABEL_RE = new RegExp(
  `^([^()«»"“”៖:：]{1,40}?)\\s*(?:[(（]([^)）]*)[)）])?\\s*${COLON}\\s*(.*)$`,
);

/** Remove markdown/bullet decoration: "**តាមាស**", "- ", "• ", "> ". */
function undecorate(line: string): string {
  return line
    .replace(/^\s*(?:[-*•>]|\d+[.)])\s+/, '')
    .replace(/\*\*|__/g, '')
    .trim();
}

const OPEN_QUOTES = '«“"';
const CLOSE_QUOTES = '»”"';

/** Words inside « » (or “ ” / " "); null when the text has no quotes. */
function quoted(text: string): string[] | null {
  const parts: string[] = [];
  const re = /«([^»]*)»|“([^”]*)”|"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) parts.push(m[1] ?? m[2] ?? m[3] ?? '');
  return parts.length > 0 ? parts : null;
}

/** Count of unclosed opening quotes (« minus »). */
function openQuotes(text: string): number {
  let n = 0;
  for (const c of text) {
    if (c === '«' || c === '“') n++;
    else if (c === '»' || c === '”') n--;
  }
  const straight = (text.match(/"/g) ?? []).length;
  return n + (straight % 2);
}

/** Spoken words of a dialogue body: inside the quotes, without (directions). */
function spoken(body: string): { text: string; directions: string[] } {
  const directions: string[] = [];
  const parts = quoted(body) ?? [body];
  const text = parts
    .join(' ')
    .replace(/[(（]([^)）]*)[)）]/g, (_, d: string) => {
      if (d.trim()) directions.push(d.trim());
      return ' ';
    })
    .replace(new RegExp(`[${OPEN_QUOTES}${CLOSE_QUOTES}]`, 'g'), '')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, directions };
}

const pad = (n: number, w: number) => String(n).padStart(w, '0');

export function parseScreenplay(
  input: string,
  opts: ScreenplayOptions = DEFAULT_OPTIONS,
): ParseResult {
  const skipSet = new Set(
    opts.skipLabels
      .split(/[,，、\n]/)
      .map((s) => nfc(s).trim().toLowerCase())
      .filter(Boolean),
  );
  const narrator = speakerId(opts.narratorName) || DEFAULT_NARRATOR;
  const result: ParseResult = { scenes: [], speakers: [], skipped: [], warnings: [] };
  const byName = new Map<string, ParsedScene>();
  const counters = new Map<string, number>();
  const speakers = new Set<string>();
  let current: ParsedScene | null = null;
  /** Who spoke last: a later «…» paragraph with no name in front is theirs too. */
  let lastSpeaker: string | null = null;

  const sceneFor = (num: number, title: string | null): ParsedScene => {
    const folder = `ឈុតទី${Array.from(String(num))
      .map((d) => KHMER_DIGITS[Number(d)])
      .join('')}`;
    let s = byName.get(folder);
    if (!s) {
      s = { scene: folder, title, number: num, lines: [] };
      byName.set(folder, s);
      result.scenes.push(s);
    } else if (!s.title && title) s.title = title;
    return s;
  };
  // Text before the first heading belongs to scene 1.
  const ensureScene = () => (current ??= sceneFor(1, null));

  const add = (speaker: string, text: string, direction: string | null, lineNo: number) => {
    const scene = ensureScene();
    const n = (counters.get(scene.scene) ?? 0) + 1;
    counters.set(scene.scene, n);
    const prefix = opts.outputPrefix.trim();
    scene.lines.push({
      speaker,
      text,
      direction,
      output: `${prefix}${pad(scene.number, 2)}_${pad(n, 4)}.wav`,
      lineNo,
    });
    if (!speakers.has(speaker)) {
      speakers.add(speaker);
      result.speakers.push(speaker);
    }
  };

  // A line with no speaker: action / description, read by the narrator when that is on.
  const handlePlain = (line: string, lineNo: number, raw: string) => {
    const { text } = opts.narration ? spoken(line.replace(/[«»“”"]/g, '')) : { text: '' };
    if (text) add(narrator, text, null, lineNo);
    else
      result.skipped.push({
        lineNo,
        text: raw.trim(),
        reason: opts.narration ? 'only a (direction)' : 'no speaker',
      });
  };

  const rows = input.replace(/\r\n?/g, '\n').split('\n');

  /** Words from row i on, joined over the next lines until the quote closes. */
  const collect = (start: string, i: number): [string, number] => {
    let body = start;
    let j = i;
    while (openQuotes(body) > 0 && j + 1 < rows.length && rows[j + 1].trim()) {
      j++;
      body += ' ' + nfc(rows[j]).trim();
    }
    if (openQuotes(body) > 0) {
      result.warnings.push(`Line ${i + 1}: the quote « is not closed with »`);
    }
    return [body, j];
  };
  for (let i = 0; i < rows.length; i++) {
    const lineNo = i + 1;
    const raw = rows[i];
    const line = undecorate(nfc(raw));
    if (!line || /^[-=*_#~]{3,}$/.test(line)) continue;
    const heading = line.replace(/^#+\s*/, '');

    const sm = SCENE_RE.exec(heading);
    if (sm) {
      const num = readNumber(sm[1]) ?? 1;
      current = sceneFor(num, sm[2].trim() || null);
      lastSpeaker = null;
      continue;
    }

    // «…» with no name in front: another paragraph of the last speaker (a new file).
    if (/^[«“"]/.test(line) && lastSpeaker !== null) {
      const [body, j] = collect(line, i);
      i = j;
      const { text, directions } = spoken(body);
      if (text) add(lastSpeaker, text, directions.length ? directions.join('; ') : null, lineNo);
      else result.skipped.push({ lineNo, text: raw.trim(), reason: 'no words to read' });
      continue;
    }
    lastSpeaker = null; // anything else ends the speaker's turn

    const lm = LABEL_RE.exec(line);
    if (lm) {
      const label = lm[1].trim();
      const direction = lm[2]?.trim() || null;
      let body = lm[3];
      const key = label.toLowerCase();
      const isLabel = label.split(/\s+/).length <= 3; // a name, not a sentence ending in ៖

      if (isLabel && skipSet.has(key)) {
        if (opts.narration && NARRATION_LABELS.has(key) && body.trim()) {
          const { text } = spoken(body.replace(/[«»“”"]/g, ''));
          if (text) add(narrator, text, null, lineNo);
          continue;
        }
        result.skipped.push({ lineNo, text: raw.trim(), reason: `«${label}» is not a character` });
        continue;
      }

      if (!isLabel) {
        handlePlain(line, lineNo, raw);
        continue;
      }
      // Dialogue. The words may start on the next line and may run over several lines.
      let j = i;
      if (!body.trim()) {
        while (j + 1 < rows.length && !rows[j + 1].trim()) j++;
        if (j + 1 < rows.length && /^\s*[«“"]/.test(rows[j + 1])) {
          j++;
          body = nfc(rows[j]).trim();
        }
      }
      [body, j] = collect(body, j);
      i = j;

      const id = speakerId(label);
      const { text, directions } = spoken(body);
      if (!text) {
        result.skipped.push({ lineNo, text: raw.trim(), reason: 'no words to read' });
        continue;
      }
      if (!isValidName(id) || hasInvisible(id)) {
        result.warnings.push(
          `Line ${lineNo}: «${label}» can't be a speaker name (letters, digits, _ and - only); skipped`,
        );
        result.skipped.push({ lineNo, text: raw.trim(), reason: 'speaker name not allowed' });
        continue;
      }
      const all = [direction, ...directions].filter((d): d is string => !!d);
      add(id, text, all.length ? all.join('; ') : null, lineNo);
      lastSpeaker = id;
      continue;
    }

    handlePlain(line, lineNo, raw);
  }

  return result;
}

/** One scene entry per character in each scene, in order of first appearance. */
export function toBatchJsonc(
  parsed: ParseResult,
  settings: Record<string, SpeakerSettings>,
  opts: Pick<ScreenplayOptions, 'comments'> = DEFAULT_OPTIONS,
): string {
  const q = (s: string) => JSON.stringify(s);
  const out: string[] = [];
  if (opts.comments) {
    out.push('// Made by KhmerVox "Script → JSON". Outputs are numbered in story order.');
  }
  out.push('[');
  for (const scene of parsed.scenes) {
    if (opts.comments) out.push(`  // ${scene.scene}${scene.title ? `៖ ${scene.title}` : ''}`);
    const order: string[] = [];
    for (const l of scene.lines) if (!order.includes(l.speaker)) order.push(l.speaker);
    for (const sp of order) {
      const s = settings[sp] ?? { description: '', seed: '' };
      out.push('  {');
      out.push(`    "scene": ${q(scene.scene)},`);
      out.push(`    "speaker": ${q(sp)},`);
      if (s.description.trim()) out.push(`    "description": ${q(s.description.trim())},`);
      const seed = s.seed.trim();
      if (/^\d+$/.test(seed)) out.push(`    "seed": ${Number(seed)},`);
      out.push('    "scripts": [');
      for (const l of scene.lines) {
        if (l.speaker !== sp) continue;
        if (opts.comments && l.direction)
          out.push(`      // (${l.direction.replace(/\*\//g, '* /')})`);
        out.push(`      { "text": ${q(l.text)}, "output": ${q(l.output)} },`);
      }
      out.push('    ],');
      out.push('  },');
    }
  }
  out.push(']');
  return out.join('\n') + '\n';
}

export function lineCount(parsed: ParseResult): number {
  return parsed.scenes.reduce((n, s) => n + s.lines.length, 0);
}
