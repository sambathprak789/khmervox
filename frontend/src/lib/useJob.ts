import { useCallback, useEffect, useRef, useState } from 'react';
import { cancelJob, getCurrentJob, getJob, regenerateItem, startBatch } from '../api/client';
import type { Job } from '../api/types';

/** Poll interval while a job runs (spec 2.3 D5: every 1–2 s). */
export const JOB_POLL_MS = 1500;

export interface JobState {
  job: Job | null;
  /** The last error from starting / polling / an action. */
  error: unknown;
  start: (text: string) => Promise<string[] | null>;
  regenerate: (output: string) => Promise<void>;
  cancel: () => Promise<void>;
  clearError: () => void;
}

/**
 * The batch job: starts it, polls GET /batch/{id} until it finishes, and picks up the
 * current job again after a page reload. ``onProgress`` runs when more scripts finish
 * (used to refresh samples, which the job may create by voice design).
 */
export function useJob(enabled: boolean, onProgress: () => void): JobState {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<unknown>(null);
  const finishedRef = useRef(-1);
  const progressRef = useRef(onProgress);
  useEffect(() => {
    progressRef.current = onProgress;
  }, [onProgress]);

  const accept = useCallback((j: Job) => {
    setJob(j);
    const finished = j.counts.done + j.counts.error;
    if (finished !== finishedRef.current) {
      finishedRef.current = finished;
      progressRef.current();
    }
  }, []);

  // Pick up the current job once the backend is ready.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    getCurrentJob()
      .then((j) => {
        if (!cancelled && j) accept(j);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled, accept]);

  // Poll while the job is not finished.
  const jobId = job?.job_id;
  const active = job !== null && job.status !== 'finished';
  useEffect(() => {
    if (!jobId || !active) return;
    const ctrl = new AbortController();
    const timer = window.setInterval(() => {
      getJob(jobId, ctrl.signal)
        .then(accept)
        .catch((err) => {
          if (!(err instanceof DOMException && err.name === 'AbortError')) setError(err);
        });
    }, JOB_POLL_MS);
    return () => {
      window.clearInterval(timer);
      ctrl.abort();
    };
  }, [jobId, active, accept]);

  const start = useCallback(
    async (text: string) => {
      setError(null);
      try {
        const { job_id, warnings } = await startBatch(text);
        accept(await getJob(job_id));
        return warnings;
      } catch (err) {
        setError(err);
        return null;
      }
    },
    [accept],
  );

  const regenerate = useCallback(
    async (output: string) => {
      if (!jobId) return;
      setError(null);
      try {
        await regenerateItem(jobId, output);
        accept(await getJob(jobId));
      } catch (err) {
        setError(err);
      }
    },
    [jobId, accept],
  );

  const cancel = useCallback(async () => {
    if (!jobId) return;
    setError(null);
    try {
      accept(await cancelJob(jobId));
    } catch (err) {
      setError(err);
    }
  }, [jobId, accept]);

  return { job, error, start, regenerate, cancel, clearError: () => setError(null) };
}
