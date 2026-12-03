import { describe, expect, it } from 'vitest';
import { validateBatch } from './batch';
import {
  DEFAULT_OPTIONS,
  lineCount,
  parseScreenplay,
  readNumber,
  speakerId,
  toBatchJsonc,
} from './screenplay';

const SCENE5 = `ឈុតទី ៥៖ ក្រពើក្បត់គុណ
ទីកន្លែង៖ មាត់ទន្លេ ពេលរសៀល
រូបភាព៖ ក្រពើខាំជើងតាមាសភ្លាម នៅពេលឡើងដល់ច្រាំង។
សំឡេង៖ ទឹកខ្ទាត «ឆ្វាក!»

តាមាស (ស្រែក)៖ «អូយ! ឯងធ្វើអីហ្នឹង? ឯងសន្យាហើយថា មិនធ្វើបាបយើង!»

ក្រពើ (សើចក្នុងបំពង់ក មាត់នៅខាំជើង)៖ «ហឹ ហឹ ហឹ... ខ្ញុំឃ្លានណាស់ លោកពូ។ អត់អាហារជាច្រើនថ្ងៃហើយ។ ក្រពើស៊ីមនុស្ស ជារឿងធម្មតាទេ។»

តាមាស៖ «ធ្វើគុណ បែរជាបានទោសវិញ! មិនយុត្តិធម៌ទេ! យើងសុំឲ្យអ្នកដទៃកាត់ក្ដីសិន!»

ក្រពើ (គិតថាខ្លួនឈ្នះច្បាស់)៖ «បាន! យើងសួរចៅក្រមបីនាក់។ បើទាំងបីថាខ្ញុំខុស ខ្ញុំលែងលោកពូ។ តែបើគេថាខ្ញុំត្រូវ... ខ្ញុំស៊ីលោកពូ!»
`;

describe('readNumber / speakerId', () => {
  it('reads Khmer and ASCII digits', () => {
    expect(readNumber('៥')).toBe(5);
    expect(readNumber('១២')).toBe(12);
    expect(readNumber('07')).toBe(7);
    expect(readNumber('x')).toBeNull();
  });
  it('makes names folder-safe', () => {
    expect(speakerId('លោក តា')).toBe('លោក_តា');
    expect(speakerId('តា\u200Bមាស ')).toBe('តាមាស');
  });
});

describe('parseScreenplay', () => {
  const r = parseScreenplay(SCENE5);

  it('finds the scene, the characters and the dialogue in story order', () => {
    expect(r.scenes).toHaveLength(1);
    expect(r.scenes[0].scene).toBe('ឈុតទី៥');
    expect(r.scenes[0].title).toBe('ក្រពើក្បត់គុណ');
    expect(r.speakers).toEqual(['តាមាស', 'ក្រពើ']);
    expect(r.scenes[0].lines.map((l) => [l.speaker, l.output])).toEqual([
      ['តាមាស', 's05_0001.wav'],
      ['ក្រពើ', 's05_0002.wav'],
      ['តាមាស', 's05_0003.wav'],
      ['ក្រពើ', 's05_0004.wav'],
    ]);
  });

  it('keeps only the spoken words; directions go aside', () => {
    const [first, second] = r.scenes[0].lines;
    expect(first.text).toBe('អូយ! ឯងធ្វើអីហ្នឹង? ឯងសន្យាហើយថា មិនធ្វើបាបយើង!');
    expect(first.direction).toBe('ស្រែក');
    expect(second.direction).toBe('សើចក្នុងបំពង់ក មាត់នៅខាំជើង');
    expect(r.scenes[0].lines[2].direction).toBeNull();
  });

  it('skips place, picture and sound lines', () => {
    expect(r.skipped.map((s) => s.lineNo)).toEqual([2, 3, 4]);
    expect(r.warnings).toEqual([]);
  });

  it('reads the narration when asked', () => {
    const n = parseScreenplay(SCENE5, { ...DEFAULT_OPTIONS, narration: true });
    expect(n.speakers).toEqual(['អ្នកនិទាន', 'តាមាស', 'ក្រពើ']);
    expect(n.scenes[0].lines[0].text).toBe('ក្រពើខាំជើងតាមាសភ្លាម នៅពេលឡើងដល់ច្រាំង។');
    expect(lineCount(n)).toBe(5);
    expect(n.skipped.map((s) => s.lineNo)).toEqual([2, 4]); // place and sound stay silent
  });

  it('reads words on the next line(s) and inline directions', () => {
    const p = parseScreenplay('**នាគ** (ខឹង)៖\n«ឯងហ៊ានណាស់!\n(ងាកមុខ) ចេញទៅ!»\n- ក្មេង ប្រុស: "បាទ"');
    expect(p.scenes[0].scene).toBe('ឈុតទី១');
    expect(p.scenes[0].lines.map((l) => [l.speaker, l.text, l.direction])).toEqual([
      ['នាគ', 'ឯងហ៊ានណាស់! ចេញទៅ!', 'ខឹង; ងាកមុខ'],
      ['ក្មេង_ប្រុស', 'បាទ', null],
    ]);
  });

  it('gives a «…» paragraph with no name to the last speaker', () => {
    const p = parseScreenplay(`ឈុតទី ៩៖ សាលក្រម

សុភាទន្សាយ (ឈរលើកង់រទេះ សំឡេងម៉ឺងម៉ាត់)៖

«ឥឡូវរឿងរ៉ាវត្រឡប់ទៅដូចដើមវិញហើយ។ ក្រពើអើយ! មនុស្សម្នាក់នេះធ្វើល្អចំពោះឯង តែឯងបែរជាសងគុណដោយការក្បត់។ អ្នកណាមិនដឹងគុណ អ្នកនោះគ្មាននរណាហ៊ានជួយទៀតទេ។»

«សាលក្រមរបស់យើងគឺ៖ ឯងនៅទីនេះ ដូចពីដើម។ ចាំទឹកភ្លៀងមកដល់ ហើយគិតឲ្យបានច្បាស់ពីអំពើរបស់ខ្លួន។ តាមាស! លោកពូទៅផ្ទះចុះ។»

ក្រពើ (ខ្មាស អោនមុខ)៖

«ខ្ញុំ... ខ្ញុំខុសហើយ...»

តាមាស (លើកដៃសំពះ)៖

«អរគុណលោកទន្សាយ! បើគ្មានលោក ខ្ញុំស្លាប់បាត់ហើយ។»

សុភាទន្សាយ (ញញឹម ពព្រិចភ្នែក)៖

«ធ្វើល្អ ជារឿងល្អ។ តែត្រូវចេះពិចារណាផង ពូ។»
`);
    expect(p.skipped).toEqual([]);
    expect(p.warnings).toEqual([]);
    expect(p.scenes[0].lines.map((l) => [l.speaker, l.output, l.direction])).toEqual([
      ['សុភាទន្សាយ', 's09_0001.wav', 'ឈរលើកង់រទេះ សំឡេងម៉ឺងម៉ាត់'],
      ['សុភាទន្សាយ', 's09_0002.wav', null],
      ['ក្រពើ', 's09_0003.wav', 'ខ្មាស អោនមុខ'],
      ['តាមាស', 's09_0004.wav', 'លើកដៃសំពះ'],
      ['សុភាទន្សាយ', 's09_0005.wav', 'ញញឹម ពព្រិចភ្នែក'],
    ]);
    expect(p.scenes[0].lines[1].text).toBe(
      'សាលក្រមរបស់យើងគឺ៖ ឯងនៅទីនេះ ដូចពីដើម។ ចាំទឹកភ្លៀងមកដល់ ហើយគិតឲ្យបានច្បាស់ពីអំពើរបស់ខ្លួន។ តាមាស! លោកពូទៅផ្ទះចុះ។',
    );
  });

  it('does not give a quote after an action line to anyone', () => {
    const p = parseScreenplay('ក៖ «មួយ»\nរូបភាព៖ ភ្លៀងធ្លាក់\n«ពីរ»');
    expect(lineCount(p)).toBe(1);
  });

  it('warns about an unclosed quote', () => {
    const p = parseScreenplay('តា៖ «សួស្ដី');
    expect(p.warnings[0]).toMatch(/Line 1/);
    expect(p.scenes[0].lines[0].text).toBe('សួស្ដី');
  });

  it('numbers each scene on its own and joins repeated headings', () => {
    const p = parseScreenplay('Scene 1: A\nក៖ «មួយ»\nឈុតទី ២\nខ៖ «ពីរ»\nឈុតទី ១\nក៖ «បី»', {
      ...DEFAULT_OPTIONS,
      outputPrefix: 'ep1_s',
    });
    expect(p.scenes.map((s) => [s.scene, s.lines.map((l) => l.output)])).toEqual([
      ['ឈុតទី១', ['ep1_s01_0001.wav', 'ep1_s01_0002.wav']],
      ['ឈុតទី២', ['ep1_s02_0001.wav']],
    ]);
  });

  it('does not take a long sentence ending in ៖ as a speaker', () => {
    const p = parseScreenplay('ពេលនោះ គាត់ ក៏ និយាយ ថា៖ «ទៅ»');
    expect(lineCount(p)).toBe(0);
    expect(p.skipped).toHaveLength(1);
  });
});

describe('toBatchJsonc', () => {
  it('makes a valid batch with one entry per character per scene', () => {
    const r = parseScreenplay(SCENE5);
    const json = toBatchJsonc(r, {
      តាមាស: { description: 'សម្លេងបុរសចំណាស់', seed: '42' },
      ក្រពើ: { description: '', seed: '' },
    });
    expect(json).toContain('// (ស្រែក)');
    const v = validateBatch(json, new Set(['ក្រពើ']), 5000, 1000);
    expect(v.errors).toEqual([]);
    expect(
      v.scenes?.map((s) => [s.scene, s.speaker, s.description, s.seed, s.scripts.length]),
    ).toEqual([
      ['ឈុតទី៥', 'តាមាស', 'សម្លេងបុរសចំណាស់', 42, 2],
      ['ឈុតទី៥', 'ក្រពើ', null, null, 2],
    ]);
  });

  it('can leave the comments out', () => {
    const json = toBatchJsonc(parseScreenplay(SCENE5), {}, { comments: false });
    expect(json).not.toContain('//');
    expect(JSON.parse(json.replace(/,(\s*[\]}])/g, '$1'))).toHaveLength(2);
  });
});
