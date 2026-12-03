import { useMemo } from 'react';
import { fileUrl } from '../api/client';
import { buildConversation } from '../lib/conversation';
import type { TableScene } from '../lib/table';
import { StatusPill } from './ResultsTable';

interface Props {
  scenes: TableScene[];
  /** Set when the scenes come from a job: finished lines can be played. */
  jobId?: string;
}

/** The batch as a dialogue: scene by scene, "Speaker: words", one colour per speaker. */
export function Conversation({ scenes, jobId }: Props) {
  const conv = useMemo(() => buildConversation(scenes), [scenes]);
  if (conv.scenes.length === 0) return null;
  const lines = conv.scenes.reduce((n, s) => n + s.lines.length, 0);

  return (
    <section className="card">
      <h2 className="card__title">Conversation</h2>
      <p className="muted small">
        {lines} line{lines === 1 ? '' : 's'} in story order (sorted by output name)
        {jobId ? ' · finished lines can be played' : ''}.
      </p>
      <div className="conv-legend" lang="km">
        {conv.speakers.map((s, i) => (
          <span key={s} className={`conv-chip conv--c${i % 8}`}>
            {s}
          </span>
        ))}
      </div>
      {conv.scenes.map((scene) => (
        <details key={scene.scene} className="conv-scene" open>
          <summary>
            <h3 lang="km">{scene.scene}</h3>
            <span className="muted small">
              {scene.lines.length} line{scene.lines.length === 1 ? '' : 's'}
            </span>
          </summary>
          <div className="table-wrap">
            <table className="table conv-table">
              <tbody>
                {scene.lines.map((l) => (
                  <tr key={l.output} className={`conv-row conv--c${l.color}`}>
                    <td className="conv-line" lang="km">
                      <span className="conv-name">{l.speaker}:</span> {l.text}
                      <div className="muted small mono">{l.output}</div>
                    </td>
                    <td className="conv-audio">
                      {jobId && l.status === 'done' ? (
                        <audio controls preload="none" src={fileUrl(jobId, l.output, l.attempts)} />
                      ) : jobId ? (
                        <StatusPill status={l.status} />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ))}
    </section>
  );
}
