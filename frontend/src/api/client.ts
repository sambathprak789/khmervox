import type { ErrorBody, Health } from './types';

/** An error returned by the backend (or a network failure, with status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly details: string[];

  constructor(status: number, message: string, details: string[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

/** Turn a non-OK response into an ApiError, reading the `{error, details}` JSON body if present. */
export async function toApiError(res: Response): Promise<ApiError> {
  let body: Partial<ErrorBody> | null;
  try {
    body = (await res.json()) as Partial<ErrorBody>;
  } catch {
    body = null;
  }
  const message =
    body && typeof body.error === 'string' && body.error
      ? body.error
      : res.status === 524
        ? 'The request took longer than 100 seconds, the public tunnel limit. Try a shorter text.'
        : `Request failed (HTTP ${res.status})`;
  const details = Array.isArray(body?.details) ? body.details.map(String) : [];
  return new ApiError(res.status, message, details);
}

/**
 * fetch() on the same origin. The session cookie is sent automatically
 * (credentials: 'same-origin' is the default), so there is no API key in the frontend.
 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Cannot reach the backend. Is the Colab notebook still running?');
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  return (await res.json()) as T;
}

export function getHealth(): Promise<Health> {
  return apiJson<Health>('/health', { cache: 'no-store' });
}

/** A generated clip, ready to play and download. */
export interface AudioResult {
  blob: Blob;
  filename: string;
  durationSec: number | null;
}

/** Read `filename="..."` (or RFC 5987 `filename*=UTF-8''...`) from a Content-Disposition header. */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  const name = plain ? (plain[1] ?? plain[2]).trim() : '';
  return name || fallback;
}

export async function toAudioResult(res: Response, fallbackName: string): Promise<AudioResult> {
  const duration = Number(res.headers.get('X-Duration-Sec'));
  return {
    blob: await res.blob(),
    filename: filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName),
    durationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
  };
}

/** POST /tts {text} → WAV (spec 2.3 B). */
export async function postTts(text: string, signal?: AbortSignal): Promise<AudioResult> {
  const res = await apiFetch('/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
    signal,
  });
  return toAudioResult(res, 'tts.wav');
}
