// The batch read as a conversation: per scene, every speaker's lines merged in story order.
import type { Script } from '../api/types';
import type { TableScene } from './table';

export const SPEAKER_COLORS = 8; // conv--c0 … conv--c7 in app.css

export interface ConversationLine extends Script {
  speaker: string;
  /** 0 … SPEAKER_COLORS-1, the same for a speaker in every scene. */
  color: number;
}

export interface ConversationScene {
  scene: string;
  lines: ConversationLine[];
}

// Story order = output names in natural order (s05_0002 before s05_0010, ២ before ១០).
const collator = new Intl.Collator(['km', 'en'], { numeric: true, sensitivity: 'base' });

/** Group entries by scene (first-appearance order) and sort each scene's lines by output. */
export function buildConversation(scenes: TableScene[]): {
  scenes: ConversationScene[];
  speakers: string[];
} {
  const speakers: string[] = [];
  const colorOf = (s: string) => {
    let i = speakers.indexOf(s);
    if (i < 0) i = speakers.push(s) - 1;
    return i % SPEAKER_COLORS;
  };
  const byScene = new Map<string, ConversationScene>();
  for (const entry of scenes) {
    const color = colorOf(entry.speaker_id);
    let group = byScene.get(entry.scene);
    if (!group) {
      group = { scene: entry.scene, lines: [] };
      byScene.set(entry.scene, group);
    }
    for (const sc of entry.scripts) group.lines.push({ ...sc, speaker: entry.speaker_id, color });
  }
  const out = [...byScene.values()];
  for (const g of out) g.lines.sort((a, b) => collator.compare(a.output, b.output));
  return { scenes: out, speakers };
}
