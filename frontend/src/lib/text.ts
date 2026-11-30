/**
 * Character count that matches Python's len() on the backend (Unicode code points),
 * so the counter and the server's limit agree for Khmer text.
 */
export function charCount(text: string): number {
  return Array.from(text).length;
}

export type TextProblem = 'empty' | 'too_long' | null;

export function textProblem(text: string, maxChars: number): TextProblem {
  if (!text.trim()) return 'empty';
  if (charCount(text) > maxChars) return 'too_long';
  return null;
}

/** "3.2 s", "1 min 05 s" */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds - m * 60);
  return `${m} min ${String(s).padStart(2, '0')} s`;
}
