import { useEffect, useState } from 'react';
import { Header } from './components/Header';
import { Tabs } from './components/Tabs';
import { tabFromHash, type TabId } from './lib/tabs';
import {
  applyTheme,
  loadThemeChoice,
  resolveTheme,
  saveThemeChoice,
  systemPrefersDark,
  type ThemeChoice,
} from './lib/theme';
import { useSamples } from './lib/samples';
import { useHealth } from './lib/useHealth';
import { BatchTab } from './tabs/BatchTab';
import { CloneTab } from './tabs/CloneTab';
import { ScriptTab } from './tabs/ScriptTab';
import { TtsTab } from './tabs/TtsTab';

function useHashTab(): TabId {
  const [tab, setTab] = useState<TabId>(() => tabFromHash(window.location.hash));
  useEffect(() => {
    const onHash = () => setTab(tabFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return tab;
}

function useTheme(): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(loadThemeChoice);
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    applyTheme(resolveTheme(choice, prefersDark));
  }, [choice, prefersDark]);

  const update = (c: ThemeChoice) => {
    saveThemeChoice(c);
    setChoice(c);
  };
  return [choice, update];
}

export default function App() {
  const tab = useHashTab();
  const health = useHealth();
  const samples = useSamples(health.kind === 'ready');
  const [themeChoice, setThemeChoice] = useTheme();
  // JSON sent from "Script → JSON" to the Batch tab; n changes on every send.
  const [toBatch, setToBatch] = useState<{ json: string; n: number } | null>(null);
  const sendToBatch = (json: string) => {
    setToBatch((prev) => ({ json, n: (prev?.n ?? 0) + 1 }));
    window.location.hash = '#batch';
  };

  return (
    <>
      <Header health={health} themeChoice={themeChoice} onThemeChange={setThemeChoice} />
      <main className="container">
        <Tabs active={tab} />
        {/* All tabs stay mounted (only hidden), so switching tabs keeps their state. */}
        <div role="tabpanel" hidden={tab !== 'tts'}>
          <TtsTab health={health} samples={samples} />
        </div>
        <div role="tabpanel" hidden={tab !== 'clone'}>
          <CloneTab health={health} samples={samples} />
        </div>
        <div role="tabpanel" hidden={tab !== 'script'}>
          <ScriptTab health={health} samples={samples} onSendToBatch={sendToBatch} />
        </div>
        <div role="tabpanel" hidden={tab !== 'batch'}>
          <BatchTab health={health} samples={samples} incoming={toBatch} />
        </div>
      </main>
    </>
  );
}
