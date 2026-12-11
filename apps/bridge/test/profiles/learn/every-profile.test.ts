// R85, every profile has a value (run5 revision §3; C62a "one run fits every profile"; C86 "with no data of its own its
// estimate = its declared parent ± its spread"): every profile of an entry's type in the profile store when learning
// runs (`ChainInput.profiles`) gets a value, deferred entries (R57) excepted; one without data of its own is its parent
// ± its spread, flagged noData; a file parent (`{ file: true }`, R85's file layer) is the profile's file value corrected
// by the population's `<key>.fileCorrection` ± `<key>.fileTauBetween`, its provenance recording the file value's
// fingerprint (C62a staleness). D5: the per-race-length path learns the population from the profiles below it, pools
// each profile toward its parent with the learned between spread, and writes a profile without data as its parent ± spread.
//
// Toy estimators (`support.ts`); synthetic sessions only, no data dir, no profile file, no storage (C84); every planted
// number is this file's own, never a research value.
import { describe, expect, it } from 'vitest';
import { type EntryDeclaration, type EntryKey, type ProfileId, type ProfileValue, type RaceLength, type ValueRef } from '@pitwall/domain';
import type { Estimator, ReadValue } from '@pitwall/engine/readers';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { runChain, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, declaredOf, entry, laps, num, ref, toy, toySession, TRACK, withGenerated, type ToyLog, type ToySlot } from './support.ts';

const POP: ProfileId = 'track:population';
/** A track in the store that no session ran on. */
const EMPTY: ProfileId = 'track:9';
const one = (n: number, y: number, wobble = 0): ToySlot[] => [{ ai: AI[0] as ProfileId, laps: laps(n, y, wobble) }];
const withParents = <S>(e: Estimator<S>, key: EntryKey, parents: Estimator<S>['parents'][EntryKey]): Estimator<S> => ({ ...e, parents: { [key]: parents } });
const valueOf = (r: ChainResult, p: ProfileId, k: EntryKey): ProfileValue | undefined => r.values[p]?.[k];

/** A track toy of `key` whose track parent is the population's same key, the population a root. */
const trackToy = (log: ToyLog, key: EntryKey, o: { perSetting?: boolean; sigma?: number } = {}) =>
  withParents(toy({ id: `toy-${key}`, key, who: 'track', log, sigma: o.sigma ?? 10, ...(o.perSetting === true && { perSetting: true }) }), key, {
    track: { profile: POP, key },
    trackPopulation: null,
  });

describe('R85: every profile of the entry\'s type in the store gets a value (run5 revision §3)', () => {
  const key = 'toy.lane';
  const decl = entry(key, 'track', { estimator: `toy-${key}`, kind: 3, between: true, value: 100, spread: 50, teaches: ['race'] });
  const sessions = [1, 2, 3].map((uid) => toySession({ uid, kind: 'race', slots: one(6, 120, 2) }));

  it('a track in the store with no session of its own gets its parent ± its spread, flagged noData', () => {
    const declared = declaredOf(withGenerated([decl]), { [ref(POP, `${key}.tauBetween`)]: pv(20, 0) });
    const result = runChain(chainInput({ estimators: [trackToy([], key)], sessions, entries: [decl], declared, profiles: [TRACK, EMPTY, POP] }));
    const v = valueOf(result, EMPTY, key);
    expect(v, 'the empty track has a value').toBeDefined();
    expect(result.noData).toContain(`${EMPTY}|${key}`);
    expect(v?.source.kind === 'learned' && v.source.noData).toBe(true);
    // its parent: the population's value (no data of its own: declared 100 ± 50) ± √(τ_b² + total²)
    const parent = valueOf(result, POP, key) ?? declared(POP, key);
    expect(num(v)).toBeCloseTo(num(parent), 9);
    expect(v?.total).toBeCloseTo(Math.hypot(20, parent?.total ?? NaN), 9);
    // the track with sessions learned from them
    expect(num(valueOf(result, TRACK, key))).toBeGreaterThan(110);
  });

  it('only profiles of the entry\'s type: a driver in the store gets no track entry; a deferred entry gets no value at all', () => {
    const deferred = entry('toy.wet', 'track', { estimator: 'toy-toy.wet', kind: 'deferred', value: 1, spread: 1, teaches: ['race'] });
    const result = runChain(
      chainInput({ estimators: [trackToy([], key), trackToy([], 'toy.wet')], sessions, entries: [decl, deferred], profiles: [TRACK, EMPTY, POP, AI[1] as ProfileId] }),
    );
    expect(valueOf(result, AI[1] as ProfileId, key)).toBeUndefined();
    expect(valueOf(result, EMPTY, 'toy.wet')).toBeUndefined();
    expect(valueOf(result, EMPTY, key)).toBeDefined();
  });

  it('an AI driver in the store without a session gets its value of every driver entry: its parent (the AI driver population\'s) ± its spread', () => {
    const dKey = 'toy.d';
    const d = entry(dKey, 'driver', { estimator: 'toy-d', kind: 3, between: true, value: 0, spread: 30, frames: 'ai', teaches: ['race'] });
    const est = withParents(toy({ id: 'toy-d', key: dKey, who: 'driver', log: [] }), dKey, { aiDriver: { profile: 'driver:ai-population', key: dKey }, aiPopulation: null });
    const declared = declaredOf(withGenerated([d]), { [ref('driver:ai-population', `${dKey}.tauBetween`)]: pv(7, 0) });
    const lonely: ProfileId = 'driver:ai:42';
    const result = runChain(chainInput({ estimators: [est], sessions, entries: [d], declared, profiles: [AI[0] as ProfileId, lonely, 'driver:ai-population'] }));
    const v = valueOf(result, lonely, dKey);
    expect(v).toBeDefined();
    expect(result.noData).toContain(`${lonely}|${dKey}`);
    const parent = valueOf(result, 'driver:ai-population', dKey) ?? declared('driver:ai-population', dKey);
    expect(num(v)).toBeCloseTo(num(parent), 9);
    expect(v?.total).toBeCloseTo(Math.hypot(7, parent?.total ?? NaN), 9);
  });
});

describe("R85's file parent in the chain: a filed track's parent is its file value × fileCorrection ± fileTauBetween (run5 revision §3)", () => {
  const key = 'toy.filed';
  /** A file-defaulted track entry (its declared default per track from the track file, as `pit-loss.laneMs.*`). */
  const decl: EntryDeclaration = {
    key,
    type: 'track',
    owner: 'toy',
    estimator: `toy-${key}`,
    unit: 'ms',
    range: [0, 1000],
    scope: 'each',
    declared: { file: 'track', field: 'defaults.toyFiled', spread: 80, from: { kind: 'file', note: 'toy' } },
    kind: 3,
    between: true,
    teaches: ['race'],
    conditions: [],
  };
  const est = () => withParents(toy({ id: `toy-${key}`, key, who: 'track', log: [] }), key, { track: { file: true }, trackPopulation: null });
  /** A value the track file states (its source naming the file, R85, ruling Q4 a). */
  const filed = (value: number, total: number): ProfileValue => pv(value, total, total, { source: { kind: 'declared', from: 'track file', file: 'track' } });
  /** `EMPTY`'s declared value: its file's `value`, none (`null`), or a known value no file states (an entry's `otherwise`, R94). */
  type Declared = number | null | { otherwise: number };
  /** The declared defaults: `EMPTY`'s (`Declared`, ± the declared 80), the population's 400 ± 200, the layer's planted values. */
  const declaredWith = (file: Declared): ReadValue => {
    const base = declaredOf(withGenerated([decl]), {
      [ref(POP, key)]: pv(400, 200),
      [ref(POP, `${key}.tauBetween`)]: pv(60, 0),
      [ref(POP, `${key}.fileCorrection`)]: pv(1.25, 0.1),
      [ref(POP, `${key}.fileTauBetween`)]: pv(15, 0),
    });
    return (profile, k) => {
      if (profile === EMPTY && k === key) {
        if (file === null) return { ...pv(0, 80), value: { known: false, reason: 'notApplicable' } };
        return typeof file === 'number' ? filed(file, 80) : pv(file.otherwise, 80, 80, { source: { kind: 'declared', from: 'research: toy otherwise' } });
      }
      if (profile === TRACK && k === key) return filed(300, 80);
      return base(profile, k);
    };
  };
  const sessions = [1, 2].map((uid) => toySession({ uid, kind: 'race', slots: one(6, 380, 2) }));
  const runWith = (file: Declared) => runChain(chainInput({ estimators: [est()], sessions, entries: [decl], declared: declaredWith(file), profiles: [TRACK, EMPTY, POP] }));

  it('a filed track without data: its file value × fileCorrection ± √(fileTauBetween² + (file · correction.total)²), noData', () => {
    const result = runWith(240);
    const v = valueOf(result, EMPTY, key);
    expect(v).toBeDefined();
    expect(result.noData).toContain(`${EMPTY}|${key}`);
    expect(num(v)).toBeCloseTo(240 * 1.25, 6);
    expect(v?.total).toBeCloseTo(Math.hypot(15, 240 * 0.1), 6);
  });

  it("its provenance records the file value's fingerprint: a regenerated file value marks it apart (C62a staleness)", () => {
    const a = valueOf(runWith(240), EMPTY, key);
    const b = valueOf(runWith(260), EMPTY, key);
    const usedOf = (v: ProfileValue | undefined): Record<ValueRef, string> => (v?.source.kind === 'learned' ? v.source.used : {});
    const fileRef = ref(EMPTY, key);
    expect(Object.keys(usedOf(a))).toContain(fileRef);
    expect(usedOf(a)[fileRef]).not.toBe(usedOf(b)[fileRef]);
  });

  it("a track whose file lacks the value: the population's value ± √(tauBetween² + its total²), as an unrated AI driver", () => {
    const result = runWith(null);
    const v = valueOf(result, EMPTY, key);
    expect(v).toBeDefined();
    const pop = valueOf(result, POP, key) ?? pv(400, 200);
    expect(num(v)).toBeCloseTo(num(pop), 6);
    expect(v?.total).toBeCloseTo(Math.hypot(60, pop.total), 6);
  });

  it("a track whose declared value no file states (its entry's otherwise, R94): the population's path, as a track whose file lacks it (ruling Q4 a)", () => {
    const result = runWith({ otherwise: 240 });
    const v = valueOf(result, EMPTY, key);
    expect(v).toBeDefined();
    expect(result.noData).toContain(`${EMPTY}|${key}`);
    const pop = valueOf(result, POP, key) ?? pv(400, 200);
    expect(num(v)).toBeCloseTo(num(pop), 6);
    expect(v?.total).toBeCloseTo(Math.hypot(60, pop.total), 6);
    // it rests on no file value: its provenance records none of it
    expect(Object.keys(v?.source.kind === 'learned' ? v.source.used : {})).not.toContain(ref(EMPTY, key));
    // and equals the unfiled track's value exactly
    const unfiled = valueOf(runWith(null), EMPTY, key);
    expect(num(v)).toBeCloseTo(num(unfiled), 9);
    expect(v?.total).toBeCloseTo(unfiled?.total ?? NaN, 9);
  });
});

describe('D5: the per-race-length path learns the population and every profile (run5 revision D5)', () => {
  const key = 'toy.loss';
  const decl = entry(key, 'track', { estimator: `toy-${key}`, kind: 3, between: true, value: 0, spread: 1e4, conditions: ['raceLength'], range: [-400, 400], teaches: ['race'] });
  const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];
  const PLANTED = [100, 110, 120, 130];
  const THIN: ProfileId = 'track:7';
  /** Per planted track three full and three short races (its value in both); the thin track one short race far above. */
  const sessions = () => {
    let uid = 0;
    const out = TRACKS.flatMap((track, t) =>
      (['full', 'short'] as RaceLength[]).flatMap((raceLength) => [0, 1, 2].map(() => toySession({ uid: ++uid, kind: 'race', track, raceLength, slots: one(6, PLANTED[t] as number, 2) }))),
    );
    out.push(toySession({ uid: ++uid, kind: 'race', track: THIN, raceLength: 'short', slots: one(2, 200, 2) }));
    return out;
  };
  const result = runChain(chainInput({ estimators: [trackToy([], key, { perSetting: true, sigma: 80 })], sessions: sessions(), entries: [decl], profiles: [...TRACKS, THIN, EMPTY, POP] }));

  it('the population learns from the profiles below it: its value near their mean, learned, its between spread learned', () => {
    const pop = valueOf(result, POP, key);
    expect(pop?.source.kind).toBe('learned');
    expect(result.noData).not.toContain(`${POP}|${key}`);
    expect(Math.abs(num(pop) - 115)).toBeLessThan(10);
    const between = valueOf(result, POP, `${key}.tauBetween`);
    expect(between?.source.kind).toBe('learned');
    expect(result.noData).not.toContain(`${POP}|${key}.tauBetween`);
  });

  it("a thin profile pools toward its parent (the learned population value) with the learned between spread, never toward the root's declared 0 ± 10⁴", () => {
    const thin = num(valueOf(result, THIN, key));
    const pop = num(valueOf(result, POP, key));
    // its own race reads 200 (two laps, σ 80): pulled most of the way to the population's ~115
    expect(thin).toBeLessThan(170);
    expect(thin).toBeGreaterThan(pop);
  });

  it('a profile without data gets its parent ± spread, its settings too, flagged noData', () => {
    const v = valueOf(result, EMPTY, key);
    expect(v).toBeDefined();
    expect(result.noData).toContain(`${EMPTY}|${key}`);
    const pop = valueOf(result, POP, key);
    const between = num(valueOf(result, POP, `${key}.tauBetween`));
    expect(num(v)).toBeCloseTo(num(pop), 6);
    expect(v?.total).toBeCloseTo(Math.hypot(between, pop?.total ?? NaN), 6);
    for (const rl of ['full', 'short'] as const) expect(valueOf(result, EMPTY, `${key}#${rl}`), rl).toBeDefined();
  });

  it('a planted track recovers its planted value per setting', () => {
    TRACKS.forEach((track, t) => {
      for (const rl of ['full', 'short'] as const) {
        const v = valueOf(result, track, `${key}#${rl}`);
        expect(Math.abs(num(v) - (PLANTED[t] as number)), `${track}#${rl}`).toBeLessThan(15);
      }
    });
  });
});
