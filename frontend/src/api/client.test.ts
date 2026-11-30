import { describe, expect, it } from 'vitest';
import { toApiError } from './client';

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

  it('falls back when the body is not JSON', async () => {
    const res = new Response('<html>oops</html>', { status: 502 });
    const err = await toApiError(res);
    expect(err.message).toBe('Request failed (HTTP 502)');
    expect(err.details).toEqual([]);
  });
});
