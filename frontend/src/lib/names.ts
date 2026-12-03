// Rules for names that become folders and files: scene, speaker (sample id), output.
// Mirrors backend/names.py: Latin letters, digits, _ and - (and . in file names), plus Khmer
// letters, vowel signs, coeng and Khmer digits. No spaces, no Khmer punctuation (។ ៕ ៖ ៗ …),
// no invisible characters (e.g. a zero-width space hiding in copied Khmer text).
// Names are compared and stored in Unicode NFC.

const KHMER = '\\u1780-\\u17D3\\u17DD\\u17E0-\\u17E9'; // ក–៓, ៝, ០–៩ (as regex escapes)
export const NAME_RE = new RegExp(`^[A-Za-z0-9_${KHMER}-]+$`);
export const OUTPUT_RE = new RegExp(`^[A-Za-z0-9_.${KHMER}-]+$`);
const INVISIBLE_RE = new RegExp('[\\u00AD\\u200B-\\u200D\\u2060\\uFEFF]');
export const MAX_NAME_CHARS = 64;
export const MAX_OUTPUT_CHARS = 128;
/** File systems allow 255 bytes per name; Khmer takes 3 bytes a character in UTF-8. */
export const MAX_OUTPUT_BYTES = 240;

export const nfc = (s: string) => s.normalize('NFC');
export const hasInvisible = (s: string) => INVISIBLE_RE.test(s);
export const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

/** Code points, like Python's len(). */
export const charLen = (s: string) => Array.from(s).length;

export function isValidName(s: string): boolean {
  return charLen(s) <= MAX_NAME_CHARS && NAME_RE.test(s);
}
