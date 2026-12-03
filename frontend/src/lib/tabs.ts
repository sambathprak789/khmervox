export const TABS = [
  { id: 'tts', label: 'Text → Speech' },
  { id: 'clone', label: 'Clone voice' },
  { id: 'script', label: 'Script → JSON' },
  { id: 'batch', label: 'Batch JSON' },
] as const;

export type TabId = (typeof TABS)[number]['id'];

export const DEFAULT_TAB: TabId = 'tts';

/** Read the active tab from a URL hash like "#batch" (spec 3.1). Unknown hashes fall back to the default. */
export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, '').trim().toLowerCase();
  const match = TABS.find((t) => t.id === id);
  return match ? match.id : DEFAULT_TAB;
}
