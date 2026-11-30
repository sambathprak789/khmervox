import { useCallback, useEffect, useRef, useState } from 'react';
import { restoreTask, type AudioResult } from '../api/client';
import type { TaskInfo } from '../api/types';
import { useStoredJson } from './storage';

interface LastTask {
  taskId: string;
  text: string;
}

export interface TaskRunner {
  busy: boolean;
  task: TaskInfo | null;
  error: unknown;
  result: AudioResult | null;
  /** Run a Text → Speech / Clone request; the result is remembered across reloads. */
  run: (
    text: string,
    start: (opts: { signal: AbortSignal; onUpdate: (t: TaskInfo) => void }) => Promise<AudioResult>,
  ) => Promise<void>;
  clear: () => void;
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

/**
 * State of a generate-and-wait tab. The last task id is kept in the browser, so after a
 * reload the clip is fetched from Colab again (or polled, if it is still running).
 */
export function useTaskRunner(storageKey: string, ready: boolean): TaskRunner {
  const [last, setLast] = useStoredJson<LastTask | null>(storageKey, null);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<TaskInfo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<AudioResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const restoredRef = useRef(false);

  useEffect(() => () => abortRef.current?.abort(), []);

  // After a reload: get the last clip back once the backend is ready.
  useEffect(() => {
    if (!ready || restoredRef.current) return;
    restoredRef.current = true;
    if (!last) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true); // eslint-disable-line react-hooks/set-state-in-effect
    restoreTask(last.taskId, last.text, { signal: ctrl.signal, onUpdate: setTask })
      .then((r) => {
        if (r) setResult(r);
        else setLast(null); // Colab restarted: the clip is gone
      })
      .catch((err) => {
        if (!isAbort(err)) setError(err);
      })
      .finally(() => setBusy(false));
  }, [ready, last, setLast]);

  const run: TaskRunner['run'] = useCallback(
    async (text, start) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setBusy(true);
      setTask(null);
      setError(null);
      let remembered = '';
      try {
        const r = await start({
          signal: ctrl.signal,
          onUpdate: (t) => {
            setTask(t);
            if (t.task_id !== remembered) {
              remembered = t.task_id; // remember it while it runs, so a reload can wait for it
              setLast({ taskId: t.task_id, text: text.trim() });
            }
          },
        });
        setResult(r);
      } catch (err) {
        if (!isAbort(err)) setError(err);
      } finally {
        setBusy(false);
      }
    },
    [setLast],
  );

  const clear = useCallback(() => {
    abortRef.current?.abort();
    setBusy(false);
    setTask(null);
    setError(null);
    setResult(null);
    setLast(null);
  }, [setLast]);

  return { busy, task, error, result, run, clear };
}
