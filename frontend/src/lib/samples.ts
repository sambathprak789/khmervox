import { useCallback, useEffect, useState } from 'react';
import { listSamples } from '../api/client';
import type { Sample } from '../api/types';

/** Same rule as the backend (spec 5.4). */
export const SAMPLE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidSampleId(id: string): boolean {
  return SAMPLE_ID_RE.test(id.trim());
}

/** First free "voice_N" id. */
export function nextSampleId(samples: Sample[], prefix = 'voice_'): string {
  const used = new Set(samples.map((s) => s.id));
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

export interface SamplesState {
  samples: Sample[];
  error: unknown;
  refresh: () => Promise<void>;
}

/** The saved samples, shared by the tabs. Loads once the backend is reachable. */
export function useSamples(enabled: boolean): SamplesState {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [error, setError] = useState<unknown>(null);

  const refresh = useCallback(async () => {
    try {
      setSamples(await listSamples());
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    if (enabled) void refresh(); // eslint-disable-line react-hooks/set-state-in-effect
  }, [enabled, refresh]);

  return { samples, error, refresh };
}
