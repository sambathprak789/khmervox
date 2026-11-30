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
  } catch {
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
