import { useMemo, useState } from 'react';
import { DEFAULT_LIMITS } from '../api/types';
import { validateBatch } from '../lib/batch';
import type { SamplesState } from '../lib/samples';
import {
  DEFAULT_OPTIONS,
  lineCount,
  parseScreenplay,
  toBatchJsonc,
  type ScreenplayOptions,
  type SpeakerSettings,
} from '../lib/screenplay';
import { randomSeed } from '../lib/seed';
import { clearStored, loadStored, useStoredJson, useStoredString } from '../lib/storage';
import type { HealthState } from '../lib/useHealth';

interface Props {
  health: HealthState;
  samples: SamplesState;
  /** Put the JSON in the Batch JSON tab and open it. */
  onSendToBatch: (json: string) => void;
}

const KEY_PREFIX = 'khmervox.script.';
const BATCH_JSON_KEY = 'khmervox.batch.json';

const EXAMPLE = `ឈុតទី ១៖ ទន្សាយនិងអណ្ដើក
ទីកន្លែង៖ វាលស្មៅ ពេលព្រឹក
រូបភាព៖ ទន្សាយលោតរំលងអណ្ដើកដែលកំពុងដើរយឺតៗ។

ទន្សាយ (សើចចំអក)៖ «អណ្ដើកអើយ! ដើរយឺតម្ល៉េះ ពេលណាទើបដល់?»

អណ្ដើក (ស្ងប់ស្ងាត់)៖ «យឺតមែន តែខ្ញុំមិនឈប់ទេ។ ចង់ប្រណាំងគ្នាទេ?»

ទន្សាយ៖ «ប្រណាំង? បាន! ខ្ញុំនឹងឈ្នះមិនខាន!»

ឈុតទី ២៖ ការប្រណាំង
សំឡេង៖ ស្លឹកឈើរំពើ
អណ្ដើក៖ «ជំហានម្ដងៗ... ជំហានម្ដងៗ...»
`;

function downloadText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ScriptTab({ health, samples, onSendToBatch }: Props) {
  const [script, setScript] = useStoredString(`${KEY_PREFIX}text`, '');
  const [opts, setOpts] = useStoredJson<ScreenplayOptions>(`${KEY_PREFIX}options`, DEFAULT_OPTIONS);
  const [voices, setVoices] = useStoredJson<Record<string, SpeakerSettings>>(
    `${KEY_PREFIX}speakers`,
    {},
  );
  const [copied, setCopied] = useState(false);
  // Older saved options may miss a field.
  const options = useMemo(() => ({ ...DEFAULT_OPTIONS, ...opts }), [opts]);
  const setOpt = <K extends keyof ScreenplayOptions>(k: K, v: ScreenplayOptions[K]) =>
    setOpts({ ...options, [k]: v });

  const limits = 'health' in health ? health.health.limits : DEFAULT_LIMITS;
  const saved = useMemo(() => new Set(samples.samples.map((s) => s.id)), [samples.samples]);

  const parsed = useMemo(() => parseScreenplay(script, options), [script, options]);
  const lines = lineCount(parsed);
  const json = useMemo(
    () => (lines > 0 ? toBatchJsonc(parsed, voices, options) : ''),
    [parsed, voices, options, lines],
  );
  const check = useMemo(
    () => (json ? validateBatch(json, saved, limits.max_scripts, limits.max_text_chars) : null),
    [json, saved, limits.max_scripts, limits.max_text_chars],
  );

  const voice = (name: string): SpeakerSettings => voices[name] ?? { description: '', seed: '' };
  const setVoice = (name: string, patch: Partial<SpeakerSettings>) =>
    setVoices({ ...voices, [name]: { ...voice(name), ...patch } });

  const send = () => {
    const current = loadStored(BATCH_JSON_KEY);
    if (
      current &&
      current.trim() &&
      current !== json &&
      !window.confirm('Replace the JSON in the Batch JSON tab?')
    )
      return;
    onSendToBatch(json);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the user can still select the text.
    }
  };

  const clear = () => {
    setScript('');
    clearStored(`${KEY_PREFIX}text`);
  };

  const sceneWord = (n: number) => `${n} scene${n === 1 ? '' : 's'}`;

  return (
    <>
      <section className="card">
        <h2 className="card__title">Script → JSON</h2>
        <p className="muted">
          Paste a screenplay. <code>ឈុតទី ៥៖ …</code> starts a scene;{' '}
          <code>ឈ្មោះ (ការណែនាំ)៖ «សំដី»</code> is a line of dialogue. Only the words in{' '}
          <code>« »</code> are read; <code>( )</code> directions become comments. Each scene&apos;s
          files are numbered in story order.
        </p>
        <label className="field">
          <span className="field__label">Screenplay</span>
          <textarea
            className="script-input"
            lang="km"
            rows={14}
            value={script}
            onChange={(e) => setScript(e.target.value)}
            placeholder={'ឈុតទី ១៖ ចំណងជើង\nតួអង្គ (ការណែនាំ)៖ «សំដី…»'}
          />
        </label>
        <div className="field-row">
          <label className="field field--seed">
            <span className="field__label">File prefix</span>
            <input
              type="text"
              value={options.outputPrefix}
              onChange={(e) =>
                setOpt('outputPrefix', e.target.value.replace(/[^A-Za-z0-9_-]/g, ''))
              }
            />
            <span className="field__hint">{options.outputPrefix.trim() || ''}05_0001.wav</span>
          </label>
          <label className="field field--grow">
            <span className="field__label">Labels that are not characters</span>
            <input
              type="text"
              lang="km"
              value={options.skipLabels}
              onChange={(e) => setOpt('skipLabels', e.target.value)}
            />
            <span className="field__hint">
              Comma-separated. Lines with these labels are not read.
            </span>
          </label>
        </div>
        <div className="actions">
          <span className="narrator-row">
            <label className="check">
              <input
                type="checkbox"
                checked={options.narration}
                onChange={(e) => setOpt('narration', e.target.checked)}
              />
              Narrator reads the action (រូបភាព lines and lines without a speaker) as
            </label>
            <input
              type="text"
              lang="km"
              className="narrator-input"
              aria-label="Narrator name"
              value={options.narratorName}
              onChange={(e) => setOpt('narratorName', e.target.value)}
              disabled={!options.narration}
            />
          </span>
          <label className="check">
            <input
              type="checkbox"
              checked={options.comments}
              onChange={(e) => setOpt('comments', e.target.checked)}
            />
            Keep directions as comments
          </label>
        </div>
        <div className="actions">
          <button type="button" className="btn btn--ghost" onClick={() => setScript(EXAMPLE)}>
            Load example
          </button>
          <button type="button" className="btn btn--ghost btn--sm actions__end" onClick={clear}>
            Clear
          </button>
        </div>
        {script.trim() && (
          <p className={lines > 0 ? 'ok-text' : 'muted'}>
            {lines > 0
              ? `Found ${sceneWord(parsed.scenes.length)}, ${parsed.speakers.length} speaker${parsed.speakers.length === 1 ? '' : 's'}, ${lines} line${lines === 1 ? '' : 's'} to read.`
              : 'No dialogue found yet. Write lines like: តាមាស៖ «សួស្ដី»'}
          </p>
        )}
        {parsed.warnings.length > 0 && (
          <div className="alert alert--warning" role="status">
            <ul lang="km">
              {parsed.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
        {parsed.skipped.length > 0 && (
          <details className="skipped">
            <summary className="muted small">
              {parsed.skipped.length} line{parsed.skipped.length === 1 ? '' : 's'} not read
            </summary>
            <ul lang="km" className="small">
              {parsed.skipped.map((s) => (
                <li key={s.lineNo}>
                  <span className="muted">
                    Line {s.lineNo} · {s.reason}:
                  </span>{' '}
                  {s.text}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {parsed.speakers.length > 0 && (
        <section className="card">
          <h2 className="card__title">Voices</h2>
          <p className="muted">
            One voice per character, used in every scene. A character with a saved sample of the
            same name is cloned from it; otherwise the description makes the voice once, and it is
            saved as that character&apos;s sample for the rest of the batch.
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Speaker</th>
                  <th>Lines</th>
                  <th>Voice description</th>
                  <th>Seed</th>
                </tr>
              </thead>
              <tbody>
                {parsed.speakers.map((name) => {
                  const v = voice(name);
                  const n = parsed.scenes.reduce(
                    (c, s) => c + s.lines.filter((l) => l.speaker === name).length,
                    0,
                  );
                  const has = saved.has(name);
                  return (
                    <tr key={name}>
                      <td lang="km">
                        <strong>{name}</strong>
                        <div
                          className={`small ${has || v.description.trim() ? 'muted' : 'error-text'}`}
                        >
                          {has
                            ? '✓ saved sample'
                            : v.description.trim()
                              ? 'designed from the description'
                              : 'needs a description or a saved sample'}
                        </div>
                      </td>
                      <td>{n}</td>
                      <td>
                        <input
                          type="text"
                          lang="km"
                          className="voice-desc"
                          aria-label={`Voice description for ${name}`}
                          value={v.description}
                          onChange={(e) => setVoice(name, { description: e.target.value })}
                          placeholder={
                            has ? '(not needed: uses the saved sample)' : 'សម្លេងបុរស អាយុ ៤០ ឆ្នាំ…'
                          }
                        />
                      </td>
                      <td>
                        <div className="input-group">
                          <input
                            type="text"
                            inputMode="numeric"
                            className="voice-seed"
                            aria-label={`Seed for ${name}`}
                            value={v.seed}
                            onChange={(e) =>
                              setVoice(name, { seed: e.target.value.replace(/\D/g, '') })
                            }
                          />
                          <button
                            type="button"
                            className="btn btn--ghost btn--icon"
                            title="Random seed"
                            aria-label={`Random seed for ${name}`}
                            onClick={() => setVoice(name, { seed: String(randomSeed()) })}
                          >
                            🎲
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {json && (
        <section className="card">
          <h2 className="card__title">Batch JSON</h2>
          <textarea
            className="mono json-input"
            rows={14}
            readOnly
            value={json}
            spellCheck={false}
          />
          {check && check.errors.length > 0 && (
            <div className="alert alert--error" role="alert">
              <strong>
                {check.errors.length} problem{check.errors.length === 1 ? '' : 's'} to fix
              </strong>
              <ul lang="km">
                {check.errors.slice(0, 50).map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          )}
          {check?.ok && <p className="ok-text">✓ Valid for Batch JSON.</p>}
          <div className="actions">
            <button type="button" className="btn" onClick={send}>
              Open in Batch JSON →
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => void copy()}>
              {copied ? 'Copied ✓' : 'Copy'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => downloadText(`${parsed.scenes[0]?.scene ?? 'script'}.jsonc`, json)}
            >
              Download .jsonc
            </button>
          </div>
        </section>
      )}
    </>
  );
}
