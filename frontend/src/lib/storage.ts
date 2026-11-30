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
