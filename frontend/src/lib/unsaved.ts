import { useCallback, useEffect, useState } from 'react';
import type { Job } from '../api/types';
import { loadStored, saveStored } from './storage';

/**
 * A fingerprint of the finished files: it changes when a script finishes or is made again.
 * Used to know whether the last downloaded ZIP has everything (spec 7.4).
 */
export function filesVersion(job: Job): string {
  const parts: string[] = [];
  for (const sp of job.speakers)
    for (const sc of sp.scripts)
      if (sc.status === 'done') parts.push(`${sc.output}:${sc.attempts}`);
  return parts.join('|');
}

/** True while there are finished files that are not in a downloaded ZIP. */
export function useUnsavedFiles(job: Job | null): { unsaved: boolean; markZipped: () => void } {
  const key = job ? `khmervox.zipped.${job.job_id}` : null;
  const version = job ? filesVersion(job) : '';
  const [zipped, setZipped] = useState<string | null>(null);

  useEffect(() => {
    setZipped(key ? loadStored(key) : null); // eslint-disable-line react-hooks/set-state-in-effect
  }, [key]);

  const unsaved = job !== null && job.counts.done > 0 && zipped !== version;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // the browser shows its own "Leave site?" message
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const markZipped = useCallback(() => {
    if (!key) return;
    saveStored(key, version);
    setZipped(version);
  }, [key, version]);

  return { unsaved, markZipped };
}
