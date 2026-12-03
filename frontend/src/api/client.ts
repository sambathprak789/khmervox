import type { ErrorBody, Health, Job, Sample, Script, TaskInfo } from './types';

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
  /** Set for Text → Speech / Clone results, so the clip can be saved as a sample. */
  taskId?: string;
  /** The text that was read (pre-fills the transcript when saving as a sample). */
  text?: string;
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

export interface TtsInput {
  text: string;
  description?: string;
  seed?: number | null;
}

/** How often a running task is polled (spec 2.3 B, polling). */
export const TASK_POLL_MS = 1500;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = window.setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        window.clearTimeout(t);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

/**
 * Poll a task until it is done, then download its WAV. Every request is short,
 * so the tunnel's 100-second limit never applies.
 */
export async function waitForTask(
  taskId: string,
  opts: { signal?: AbortSignal; onUpdate?: (t: TaskInfo) => void; intervalMs?: number } = {},
): Promise<AudioResult> {
  const base = `/tts/tasks/${encodeURIComponent(taskId)}`;
  for (;;) {
    const task = await apiJson<TaskInfo>(base, { cache: 'no-store', signal: opts.signal });
    opts.onUpdate?.(task);
    if (task.status === 'done') {
      const res = await apiFetch(`${base}/audio`, { signal: opts.signal });
      const result = await toAudioResult(res, task.filename);
      return { ...result, durationSec: result.durationSec ?? task.duration_sec, taskId };
    }
    if (task.status === 'error') throw new ApiError(500, task.error ?? 'Generation failed');
    await sleep(opts.intervalMs ?? TASK_POLL_MS, opts.signal);
  }
}

/** POST /tts → task_id, then poll until the WAV is ready (spec 2.3 B). */
export async function generateTts(
  input: TtsInput,
  opts: { signal?: AbortSignal; onUpdate?: (t: TaskInfo) => void } = {},
): Promise<AudioResult> {
  const { task_id } = await apiJson<{ task_id: string }>('/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: input.text,
      description: input.description?.trim() || null,
      seed: input.seed ?? null,
    }),
    signal: opts.signal,
  });
  return { ...(await waitForTask(task_id, opts)), text: input.text.trim() };
}

export interface CloneInput {
  text: string;
  /** Either an uploaded file… */
  file?: File | null;
  /** …or a saved sample id. */
  sampleId?: string | null;
  transcript?: string;
}

/** POST /tts/clone (multipart) → task_id, then poll (spec 2.3 C). */
export async function generateClone(
  input: CloneInput,
  opts: { signal?: AbortSignal; onUpdate?: (t: TaskInfo) => void } = {},
): Promise<AudioResult> {
  const form = new FormData();
  form.append('text', input.text);
  if (input.file) form.append('sample_audio', input.file, input.file.name);
  else if (input.sampleId) form.append('sample_id', input.sampleId);
  const transcript = input.transcript?.trim();
  if (transcript) form.append('sample_text', transcript);
  const { task_id } = await apiJson<{ task_id: string }>('/tts/clone', {
    method: 'POST',
    body: form,
    signal: opts.signal,
  });
  return { ...(await waitForTask(task_id, opts)), text: input.text.trim() };
}

// ----- samples -----

export async function listSamples(): Promise<Sample[]> {
  const body = await apiJson<{ samples: Sample[] }>('/samples', { cache: 'no-store' });
  return body.samples;
}

export function sampleAudioUrl(id: string): string {
  return `/samples/${encodeURIComponent(id)}/audio`;
}

export function uploadSample(id: string, file: File, transcript?: string): Promise<Sample> {
  const form = new FormData();
  form.append('id', id);
  form.append('audio', file, file.name);
  if (transcript?.trim()) form.append('transcript', transcript.trim());
  return apiJson<Sample>('/samples', { method: 'POST', body: form });
}

/** "Save as sample": keep a generated clip as a reference voice. */
export function saveSampleFromTask(
  taskId: string,
  id: string,
  transcript: string,
): Promise<Sample> {
  return apiJson<Sample>('/samples/from-task', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, id, transcript }),
  });
}

/** DELETE /samples/{id} (spec change 6.3). 409 while a running batch job uses it. */
export async function deleteSample(id: string): Promise<void> {
  await apiFetch(`/samples/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ----- batch jobs (spec 2.3 D) -----

/** POST /batch with the JSON exactly as typed (JSONC); the server validates it again. */
export function startBatch(text: string): Promise<{ job_id: string; warnings: string[] }> {
  return apiJson('/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: text,
  });
}

export function getJob(jobId: string, signal?: AbortSignal): Promise<Job> {
  return apiJson<Job>(`/batch/${encodeURIComponent(jobId)}`, { cache: 'no-store', signal });
}

/** The newest job of this Colab run, or null (so a reload can pick it up again). */
export function getCurrentJob(): Promise<Job | null> {
  return apiJson<Job | null>('/batch/current', { cache: 'no-store' });
}

export function regenerateItem(jobId: string, output: string): Promise<Script> {
  return apiJson<Script>(`/batch/${encodeURIComponent(jobId)}/item/${encodeURIComponent(output)}`, {
    method: 'POST',
  });
}

export function cancelJob(jobId: string): Promise<Job> {
  return apiJson<Job>(`/batch/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
}

/** One finished script; ``attempt`` busts the browser cache after a "Generate again". */
export function fileUrl(jobId: string, output: string, attempt = 0): string {
  return `/files/${encodeURIComponent(jobId)}/${encodeURIComponent(output)}?v=${attempt}`;
}

/** ZIP of all finished files in speaker folders + manifest.json. */
export function zipUrl(jobId: string): string {
  return `/batch/${encodeURIComponent(jobId)}/zip`;
}

/**
 * After a reload: get the result of an earlier Text → Speech / Clone task again from Colab.
 * Waits if it is still running. Returns null when Colab no longer has it (runtime restarted).
 */
export async function restoreTask(
  taskId: string,
  text: string,
  opts: { signal?: AbortSignal; onUpdate?: (t: TaskInfo) => void } = {},
): Promise<AudioResult | null> {
  try {
    return { ...(await waitForTask(taskId, opts)), text };
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 410)) return null;
    throw err;
  }
}

/** Use a saved sample under another id (Speakers panel "Use saved…"), replacing ``toId``. */
export function copySample(fromId: string, toId: string): Promise<Sample> {
  return apiJson<Sample>('/samples/copy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_id: fromId, to_id: toId }),
  });
}

export const SAMPLES_EXPORT_URL = '/samples/export';

export interface ImportReport {
  imported: string[];
  skipped: { id: string; reason: string }[];
  failed: { id: string; reason: string }[];
}

/** Add samples from an exported ZIP; existing ids are skipped unless ``replace``. */
export function importSamples(file: File, replace: boolean): Promise<ImportReport> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('replace', replace ? 'true' : 'false');
  return apiJson<ImportReport>('/samples/import', { method: 'POST', body: form });
}
