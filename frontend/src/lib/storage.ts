import { useEffect, useState } from 'react';

/** Read a value from localStorage; storage can be unavailable, so never throw. */
export function loadStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function saveStored(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not stored: the value then lasts for this page view only.
  }
}

/** useState that the browser remembers between visits (e.g. voice description, seed). */
export function useStoredString(key: string, initial: string): [string, (v: string) => void] {
  const [value, setValue] = useState(() => loadStored(key) ?? initial);
  useEffect(() => saveStored(key, value), [key, value]);
  return [value, setValue];
}

/** JSON value remembered by the browser; falls back to ``initial`` when missing or broken. */
export function useStoredJson<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const raw = loadStored(key);
    if (raw === null) return initial;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return initial;
    }
  });
  useEffect(() => saveStored(key, value === null ? null : JSON.stringify(value)), [key, value]);
  return [value, setValue];
}

/** Remove every remembered value whose key starts with ``prefix`` (the tabs' Clear buttons). */
export function clearStored(prefix: string): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
  } catch {
    // nothing stored
  }
}
