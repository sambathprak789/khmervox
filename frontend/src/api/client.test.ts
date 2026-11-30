import { describe, expect, it } from 'vitest';
import { filenameFromDisposition, toApiError } from './client';

describe('toApiError', () => {
  it('reads the {error, details} body', async () => {
    const res = new Response(JSON.stringify({ error: 'Bad input', details: ['a', 'b'] }), {
      status: 422,
      headers: { 'Content-Type': 'application/json' },
    });
    const err = await toApiError(res);
    expect(err.status).toBe(422);
    expect(err.message).toBe('Bad input');
    expect(err.details).toEqual(['a', 'b']);
  });

  it('keeps Khmer text intact', async () => {
    const res = new Response(JSON.stringify({ error: 'សួស្ដី' }), { status: 400 });
    expect((await toApiError(res)).message).toBe('សួស្ដី');
  });

  it('explains the Cloudflare 100 s timeout', async () => {
    const err = await toApiError(new Response('<html>524</html>', { status: 524 }));
    expect(err.message).toMatch(/longer than 100 seconds/);
  });

  it('falls back when the body is not JSON', async () => {
    const res = new Response('<html>oops</html>', { status: 502 });
    const err = await toApiError(res);
    expect(err.message).toBe('Request failed (HTTP 502)');
    expect(err.details).toEqual([]);
  });
});

describe('filenameFromDisposition', () => {
  it('reads the plain and UTF-8 forms', () => {
    expect(filenameFromDisposition('attachment; filename="tts_20261130-190412.wav"', 'x.wav')).toBe(
      'tts_20261130-190412.wav',
    );
    expect(filenameFromDisposition("attachment; filename*=UTF-8''a%20b.wav", 'x.wav')).toBe(
      'a b.wav',
    );
    expect(filenameFromDisposition(null, 'x.wav')).toBe('x.wav');
  });
});
