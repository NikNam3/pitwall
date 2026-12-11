// R85's file layer in the entries generator (run5 revision §3; user, decision 2 a; C62a, C62b; glossary "parent"):
// every entry whose declared default comes per track from the track file gets two generated population entries on
// `track:population`: `<key>.fileCorrection` (kind 3: a learned correction of a committed file's statements; a factor,
// parent 1×, for a `logOdds` correction parent 0) and `<key>.fileTauBetween` (the spread of filed tracks around their
// corrected file value, declared and ranged as the entry's `tauBetween`). `<key>.tauBetween` keeps its meaning. The
// from-neutral check starts `fileCorrection` at its neutral 1× (0).
//
// Declarations only: no profile file, no data dir (C84).
import { describe, expect, it } from 'vitest';
import { known, type EntryDeclaration } from '@pitwall/domain';
import { ALL_ENTRIES, entryOf, generatedOf, neutralOf, withTau } from '../../../src/shared/entries/index.ts';

/** The entries R85 names (run5 revision §3) and R94's stretch end: their declared default is the track file's per-track statement. */
const FILED = ['pit-loss.laneMs.green', 'pit-loss.laneMs.vsc', 'pit-loss.laneMs.sc', 'pit-loss.inLapShare', 'pit-loss.stretchEnd'] as const;
const correctionOf = (key: string): EntryDeclaration | undefined => entryOf(`${key}.fileCorrection`);
const tauOf = (key: string): EntryDeclaration | undefined => entryOf(`${key}.fileTauBetween`);

const declaredNumber = (d: EntryDeclaration | undefined): { value: number; spread: number } => {
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error('no declared number');
  return { value: d.declared.value.value, spread: d.declared.spread };
};

describe('the file layer: generated population entries of every file-defaulted track entry (R85)', () => {
  it('the file-defaulted entries are the ones R85 and R94 name', () => {
    const filed = ALL_ENTRIES.filter((d) => d.type === 'track' && 'file' in d.declared && d.declared.file === 'track').map((d) => d.key);
    expect([...filed].sort()).toEqual([...FILED].sort());
  });

  it.each(FILED)('%s has a fileCorrection and a fileTauBetween on track:population, kind 3, learned by its estimator', (key) => {
    const root = entryOf(key) as EntryDeclaration;
    for (const d of [correctionOf(key), tauOf(key)]) {
      expect(d, key).toBeDefined();
      expect(d?.type).toBe('track');
      expect(d?.scope).toBe('population');
      expect(d?.holder).toBe('track:population');
      expect(d?.kind).toBe(3);
      expect(d?.estimator).toBe(root.estimator);
      expect(d?.owner).toBe(root.owner);
      expect(d?.teaches).toEqual(root.teaches);
      expect(d?.between).toBe(false);
    }
  });

  it.each(['pit-loss.laneMs.green', 'pit-loss.laneMs.vsc', 'pit-loss.laneMs.sc'])('%s.fileCorrection: a factor in [0.5, 2], declared 1 ± 0.375 (range / 4), neutral', (key) => {
    const d = correctionOf(key);
    expect(d?.unit).toBe('factor');
    expect(d?.range).toEqual([0.5, 2]);
    expect(declaredNumber(d)).toEqual({ value: 1, spread: 0.375 });
    expect(d && 'value' in d.declared ? d.declared.from.kind : undefined).toBe('neutral');
  });

  it("pit-loss.inLapShare.fileCorrection: log-odds in [−3, 3], declared 0 ± 1.5 (range / 4), neutral (a share's correction is an added log-odds)", () => {
    const d = correctionOf('pit-loss.inLapShare');
    expect(d?.unit).toBe('logOdds');
    expect(d?.range).toEqual([-3, 3]);
    expect(declaredNumber(d)).toEqual({ value: 0, spread: 1.5 });
    expect(d && 'value' in d.declared ? d.declared.from.kind : undefined).toBe('neutral');
  });

  it.each(FILED)("%s.fileTauBetween is declared and ranged as the entry's tauBetween", (key) => {
    const between = entryOf(`${key}.tauBetween`);
    const fileTau = tauOf(key);
    expect(between, `${key}.tauBetween stays`).toBeDefined();
    expect(fileTau?.unit).toBe(between?.unit);
    expect(fileTau?.range).toEqual(between?.range);
    expect(declaredNumber(fileTau)).toEqual(declaredNumber(between));
  });

  it('no other entry gets a file layer: a fileCorrection or fileTauBetween exists only for a file-defaulted track entry', () => {
    const layered = ALL_ENTRIES.filter((d) => /\.(fileCorrection|fileTauBetween)$/.test(d.key)).map((d) => d.key.replace(/\.(fileCorrection|fileTauBetween)$/, ''));
    expect([...new Set(layered)].sort()).toEqual([...FILED].sort());
    // race-hazard's defaults are research numbers, not file values (run5 revision §3)
    for (const d of ALL_ENTRIES.filter((x) => x.owner === 'race-hazard')) expect(correctionOf(d.key), d.key).toBeUndefined();
  });

  it('the generator makes the layer for any file-defaulted track entry (a toy one), and none for a ratings-file one or a declared value', () => {
    const base = { type: 'track', owner: 'toy', estimator: 'toy.e', unit: 'ms', range: [0, 10_000], scope: 'each', kind: 1, between: true, teaches: ['race'], conditions: [] } as const;
    const filed: EntryDeclaration = { ...base, key: 'toy.filed', declared: { file: 'track', field: 'defaults.toy', spread: 500, from: { kind: 'file', note: 'toy' } } };
    const plain: EntryDeclaration = { ...base, key: 'toy.plain', declared: { value: known(100, 0), spread: 50, from: { kind: 'neutral', note: 'toy' } } };
    const keys = (d: EntryDeclaration) => generatedOf(d).map((g) => g.key);
    expect(keys(filed)).toEqual(expect.arrayContaining(['toy.filed.fileCorrection', 'toy.filed.fileTauBetween', 'toy.filed.tauBetween']));
    expect(keys(plain).filter((k) => /file/.test(k))).toEqual([]);
    const ai: EntryDeclaration = { ...base, type: 'driver', frames: 'ai', key: 'toy.rated', declared: { file: 'ratings', field: 'pace', spread: 1, from: { kind: 'file', note: 'toy' } } };
    expect(keys(ai).filter((k) => /file/.test(k))).toEqual([]);
    // the generated entries appear once each in the unit's list
    const all = withTau([filed]).map((d) => d.key);
    expect(all.filter((k) => k === 'toy.filed.fileCorrection')).toHaveLength(1);
  });
});

describe("the from-neutral check starts the file layer neutral, the file values kept (R85: a file value is an input like a rating)", () => {
  it.each(['pit-loss.laneMs.green', 'pit-loss.laneMs.vsc', 'pit-loss.laneMs.sc'])('%s.fileCorrection starts at 1 ± 0.375', (key) => {
    const n = neutralOf(`${key}.fileCorrection`);
    expect(n !== undefined && 'value' in n ? { value: n.value, spread: n.spread } : n).toEqual({ value: 1, spread: 0.375 });
  });

  it('pit-loss.inLapShare.fileCorrection starts at 0 ± 1.5', () => {
    const n = neutralOf('pit-loss.inLapShare.fileCorrection');
    expect(n !== undefined && 'value' in n ? { value: n.value, spread: n.spread } : n).toEqual({ value: 0, spread: 1.5 });
  });

  it.each(FILED)('%s.fileTauBetween starts at its declared prior', (key) => {
    const n = neutralOf(`${key}.fileTauBetween`);
    expect(n !== undefined && 'value' in n ? { value: n.value, spread: n.spread } : n).toEqual(declaredNumber(tauOf(key)));
  });
});
