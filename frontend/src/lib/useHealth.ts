import { useEffect, useState } from 'react';
import { ApiError, getHealth } from '../api/client';
import type { Health } from '../api/types';

/** Poll interval once the backend is ready (spec 7.4). */
export const HEALTH_INTERVAL_MS = 30_000;
/** Faster polling while the model is still loading or the backend is unreachable. */
export const HEALTH_RETRY_MS = 5_000;

export type HealthState =
  | { kind: 'checking' }
  | { kind: 'ready'; health: Health }
  | { kind: 'loading'; health: Health }
  | { kind: 'failed'; health: Health }
  | { kind: 'unauthorized' }
  | { kind: 'disconnected'; message: string };

export function toHealthState(health: Health): HealthState {
  if (health.status === 'ok') return { kind: 'ready', health };
  if (health.status === 'loading') return { kind: 'loading', health };
  return { kind: 'failed', health };
}

export function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>({ kind: 'checking' });

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const check = async () => {
      let next: HealthState;
      try {
        next = toHealthState(await getHealth());
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) next = { kind: 'unauthorized' };
        else
          next = {
            kind: 'disconnected',
            message: err instanceof Error ? err.message : String(err),
          };
      }
      if (cancelled) return;
      setState(next);
      timer = window.setTimeout(
        check,
        next.kind === 'ready' ? HEALTH_INTERVAL_MS : HEALTH_RETRY_MS,
      );
    };

    void check();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return state;
}
