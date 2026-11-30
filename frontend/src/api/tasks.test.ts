import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, generateTts } from './client';
import type { TaskInfo } from './types';

function task(status: TaskInfo['status'], extra: Partial<TaskInfo> = {}): TaskInfo {
  return {
    task_id: 't1',
    kind: 'tts',
    status,
    error: null,
    elapsed_sec: 1,
    duration_sec: status === 'done' ? 2.5 : null,
    filename: 'tts_20261130-190000.wav',
    ...extra,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('generateTts (polling)', () => {
  it('posts, polls until done, then downloads the WAV', async () => {
    const replies = [
      json({ task_id: 't1' }, 202),
      json(task('pending')),
      json(task('running')),
      json(task('done')),
      new Response('RIFF', {
        headers: { 'Content-Disposition': 'attachment; filename="tts_20261130-190000.wav"' },
      }),
    ];
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => replies.shift()!);
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];

    const result = await generateTts(
      { text: 'សួស្ដី', description: ' male ', seed: 42 },
      { onUpdate: (t) => seen.push(t.status) },
    );

    // Polling waits 1.5 s between checks; the mocked flow above needs two waits.
    expect(seen).toEqual(['pending', 'running', 'done']);
    expect(result.filename).toBe('tts_20261130-190000.wav');
    expect(result.durationSec).toBe(2.5);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/tts');
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'សួស្ដី', description: 'male', seed: 42 });
    expect(fetchMock.mock.calls[4][0]).toBe('/tts/tasks/t1/audio');
  }, 10_000);

  it('throws the task error', async () => {
    const replies = [
      json({ task_id: 't1' }, 202),
      json(task('error', { error: 'GPU out of memory.' })),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => replies.shift()!),
    );
    const err = await generateTts({ text: 'x' }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe('GPU out of memory.');
  });

  it('sends null for an empty description and seed', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      json({ error: 'stop' }, 503),
    );
    vi.stubGlobal('fetch', fetchMock);
    await generateTts({ text: 'x', description: '  ', seed: null }).catch(() => undefined);
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'x', description: null, seed: null });
  });
});
