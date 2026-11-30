import { describe, expect, it } from 'vitest';
import type { Job, Script } from '../api/types';
import { filesVersion } from './unsaved';

const sc = (output: string, status: Script['status'], attempts: number): Script => ({
  output,
  text: 't',
  status,
  error: null,
  mode: null,
  duration_sec: null,
  attempts,
  finished_at: null,
});

const job = (scripts: Script[]): Job => ({
  job_id: 'j',
  created_at: '',
  status: 'finished',
  progress: 100,
  counts: { pending: 0, running: 0, done: 0, error: 0, total: scripts.length },
  speakers: [
    {
      speaker: 'male',
      description: null,
      sample: null,
      sample_id: 'auto_male',
      seed: null,
      mode: null,
      counts: { pending: 0, running: 0, done: 0, error: 0, total: scripts.length },
      scripts,
    },
  ],
});

describe('filesVersion', () => {
  it('changes when a file finishes or is made again', () => {
    const a = filesVersion(job([sc('a.wav', 'done', 1), sc('b.wav', 'pending', 0)]));
    const b = filesVersion(job([sc('a.wav', 'done', 1), sc('b.wav', 'done', 1)]));
    const c = filesVersion(job([sc('a.wav', 'done', 2), sc('b.wav', 'done', 1)]));
    expect(new Set([a, b, c]).size).toBe(3);
    expect(filesVersion(job([sc('a.wav', 'error', 1)]))).toBe('');
  });
});
