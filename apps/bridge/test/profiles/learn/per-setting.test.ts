// The chain runner's values per race-length setting (race model Plan 2 Task M7a; R68, R69, R74, R75, R77; reviews K2,
// M1, M2, M6, N2; supervisor ruling P1FIX): each setting's τs, then each setting group's data-only estimate, then
// `raceLengthBetween` once per key and the parent once (`settingPool`); a session whose setting is 'unknown' teaches none
// of these entries; a setting without sessions is saved as the pooled value widened by `raceLengthBetween`, flagged
// noData. Synthetic sessions only (C84); planted values come back, no research number is pinned.
import { describe, expect, it } from 'vitest';
import { settingPool } from '@pitwall/analysis';
import { LEARN_HYPER_DEFAULTS, RACE_LENGTHS, type ProfileId, type RaceLength } from '@pitwall/domain';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { runChain, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, callsOf, chainInput, entry, laps, num, ref, sessionRef, toy, toySession, TRACK, type ToyLog, type ToySlot } from './support.ts';

const run = (o: Parameters<typeof chainInput>[0]): ChainResult => runChain(chainInput(o));
const nameOf = (uid: number): string => heldName(sessionRef(uid));
const POP: ProfileId = 'track:population';

/** One AI car's laps on the track, `n` laps at `y` (a small wobble). */
const one = (n: number, y: number, wobble = 0): ToySlot[] => [{ ai: AI[0] as ProfileId, laps: laps(n, y, wobble) }];

/** A per-setting toy on the track (kind 3 unless given), its range ± 40 so its generated spreads are of the data's scale. */
const perSetting = (log: ToyLog, o: { key?: string; kind?: 1 | 3; sigma?: number } = {}) => {
  const key = o.key ?? 'toy.loss';
  return {
    estimator: toy({ id: `toy-${key}`, key, who: 'track', log, perSetting: true, sigma: o.sigma ?? 10 }),
    entry: entry(key, 'track', { estimator: `toy-${key}`, kind: o.kind ?? 3, conditions: ['raceLength'], range: [-40, 40] }),
  };
};

const races = (from: number, count: number, raceLength: RaceLength | 'unknown', slots: (uid: number) => ToySlot[]) =>
  Array.from({ length: count }, (_, i) => toySession({ uid: from + i, kind: 'race', raceLength, slots: slots(from + i) }));

describe('runChain: values per race-length setting (R68)', () => {
  it('one short race leaves loss per % at the pooled value; 20 short races planted 50 % above the full ones split it within its spread (R68)', () => {
    // one thin short race beside twenty full ones: the short value stays at the pooled one
    const thin = perSetting([], { sigma: 80 });
    const a = run({ estimators: [thin.estimator], sessions: [...races(1, 20, 'full', () => one(6, 100)), ...races(21, 1, 'short', () => one(2, 150))], entries: [thin.entry] });
    const pooledA = num(a.values[TRACK]?.['toy.loss']);
    const shortA = a.values[TRACK]?.['toy.loss#short'];
    expect(Math.abs(num(shortA) - pooledA)).toBeLessThan(shortA?.total ?? 0);
    expect(Math.abs(num(shortA) - pooledA)).toBeLessThan(0.3 * 50);

    // twenty short races 50 % above twenty full ones: the settings split, each within its spread of its planted value
    const many = perSetting([], { sigma: 10 });
    const b = run({ estimators: [many.estimator], sessions: [...races(1, 20, 'full', () => one(6, 100)), ...races(21, 20, 'short', () => one(6, 150))], entries: [many.entry] });
    const full = b.values[TRACK]?.['toy.loss#full'];
    const short = b.values[TRACK]?.['toy.loss#short'];
    expect(Math.abs(num(full) - 100)).toBeLessThan(3 * (full?.total ?? 0));
    expect(Math.abs(num(short) - 150)).toBeLessThan(3 * (short?.total ?? 0));
    expect(num(short) - num(full)).toBeGreaterThan(40);
  });

  it('an unlinked practice teaches no per-setting entry and still teaches the others (R69)', () => {
    const at = (withPractice: boolean) => {
      const log: ToyLog = [];
      const p = perSetting(log);
      const q = toy({ id: 'toy-q', key: 'toy.q', who: 'track', log });
      const practice = toySession({ uid: 9, kind: 'practice', raceLength: 'unknown', slots: one(6, 300) });
      const sessions = [...races(1, 3, 'full', () => one(6, 100, 2)), ...(withPractice ? [practice] : [])];
      const result = run({ estimators: [p.estimator, q], sessions, entries: [p.entry, entry('toy.q', 'track', { estimator: 'toy-q' })] });
      return { result, log };
    };
    const { result: withIt, log } = at(true);
    const { result: without } = at(false);
    for (const c of callsOf(log, 'toy-toy.loss', 'estimateGroup')) {
      expect(c.rl).not.toContain('unknown');
      expect(c.sessions).not.toContain(nameOf(9));
    }
    for (const key of ['toy.loss', 'toy.loss#full']) {
      expect(num(withIt.values[TRACK]?.[key])).toBe(num(without.values[TRACK]?.[key]));
      expect(withIt.values[TRACK]?.[key]?.total).toBe(without.values[TRACK]?.[key]?.total);
    }
    expect(callsOf(log, 'toy-q', 'estimate').some((c) => c.sessions.includes(nameOf(9)))).toBe(true);
    expect(num(withIt.values[TRACK]?.['toy.q'])).toBeGreaterThan(num(without.values[TRACK]?.['toy.q']) + 10);
  });

  it('per-setting order: each setting\'s τs, then data-only groups, then the parent once (review M1)', () => {
    const log: ToyLog = [];
    const k = perSetting(log, { key: 'toy.k', kind: 1 });
    // seven rounds of a practice and a race each: four full ones around 100, three short ones around 130
    const sessions = [1, 2, 3, 4, 5, 6, 7].flatMap((r) => {
      const rl: RaceLength = r <= 4 ? 'full' : 'short';
      const base = (rl === 'full' ? 100 : 130) + (r % 2 === 0 ? 4 : -4);
      return [
        toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, raceLength: rl, slots: one(6, base + 1, 1) }),
        toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, raceLength: rl, slots: one(6, base - 1, 1) }),
      ];
    });
    const result = run({ estimators: [k.estimator], sessions, entries: [k.entry] });
    const groups = callsOf(log, 'toy-toy.k', 'estimateGroup');
    expect(groups.length).toBeGreaterThan(0);
    // each group holds one setting's sessions, never 'unknown'
    for (const g of groups) expect(new Set(g.rl).size).toBe(1);
    const last = (rl: RaceLength) => groups.filter((g) => g.rl[0] === rl).at(-1);
    const values = result.values[TRACK] ?? {};
    // the τs first: each group is given its setting's learned τs (R74)
    for (const rl of ['full', 'short'] as const) {
      const g = last(rl);
      expect(g, rl).toBeDefined();
      expect(g?.taus[ref(TRACK, 'toy.k')]).toEqual({ round: num(values[`toy.k#${rl}.tauRound`]), session: num(values[`toy.k#${rl}.tauSession`]) });
    }
    // then the parent once: settingPool over the groups' data-only estimates, the declared root as the pooled value's prior
    const between = num(result.values[POP]?.['toy.k.raceLengthBetween']);
    const pooled = settingPool(
      (['full', 'short'] as const).map((rl) => ({ rl, ...(last(rl)?.out[ref(TRACK, 'toy.k')] as { value: number; se: number }) })),
      { mean: 0, sd: 1e4 },
      between,
      LEARN_HYPER_DEFAULTS.nu,
    );
    expect(num(values['toy.k'])).toBeCloseTo(pooled.pooled.value, 6);
    expect(num(values['toy.k#full'])).toBeCloseTo(pooled.bySetting.full.value, 6);
    expect(num(values['toy.k#short'])).toBeCloseTo(pooled.bySetting.short.value, 6);
  });

  it('the pooled key\'s τs: a round at another setting shows as round swing against the pooled value (R77)', () => {
    const at = (lastRound: RaceLength) => {
      const k = perSetting([], { key: 'toy.k', kind: 1 });
      const sessions = [1, 2, 3, 4, 5, 6, 7].flatMap((r) => {
        const rl: RaceLength = r === 7 ? lastRound : 'full';
        const base = r === 7 && lastRound === 'short' ? 160 : 100 + (r % 2 === 0 ? 1 : -1);
        return [
          toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, raceLength: rl, slots: one(6, base + 2, 1) }),
          toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, raceLength: rl, slots: one(6, base - 2, 1) }),
        ];
      });
      return run({ estimators: [k.estimator], sessions, entries: [k.entry] }).values[TRACK] ?? {};
    };
    const mixed = at('short');
    const plain = at('full');
    expect(num(mixed['toy.k.tauRound'])).toBeGreaterThan(num(plain['toy.k.tauRound']));
    expect(num(mixed['toy.k.tauRound'])).toBeGreaterThan(num(mixed['toy.k#full.tauRound']));
  });

  it('a value read through valueAt carries its sensitivity to the #rl ref (review M6)', () => {
    const log: ToyLog = [];
    const u = perSetting(log, { key: 'toy.u' });
    const d = toy({
      id: 'toy-d',
      key: 'toy.d',
      who: 'car',
      log,
      reads: ['toy-toy.u'],
      minus: (read, _p, rl) => num(read(TRACK, rl === 'unknown' ? 'toy.u' : `toy.u#${rl}`)),
    });
    const result = run({ estimators: [u.estimator, d], sessions: races(1, 3, 'full', () => one(6, 100, 2)), entries: [u.entry, entry('toy.d', 'car', { estimator: 'toy-d' })] });
    const v = result.values['car:0']?.['toy.d'];
    expect(v?.sensitivities[ref(TRACK, 'toy.u#full')]).toBeCloseTo(-1, 6);
    expect(v?.sensitivities[ref(TRACK, 'toy.u')] ?? 0).toBe(0);
  });

  it('a setting without sessions is saved as the pooled value ± √(total² + raceLengthBetween²), flagged noData (R63, R76)', () => {
    const p = perSetting([]);
    const result = run({ estimators: [p.estimator], sessions: races(1, 3, 'full', () => one(6, 100, 2)), entries: [p.entry] });
    const pooled = result.values[TRACK]?.['toy.loss'];
    const between = num(result.values[POP]?.['toy.loss.raceLengthBetween']);
    for (const rl of RACE_LENGTHS.filter((x) => x !== 'full')) {
      const v = result.values[TRACK]?.[`toy.loss#${rl}`];
      expect(num(v), rl).toBeCloseTo(num(pooled), 9);
      expect(v?.total, rl).toBeCloseTo(Math.hypot(pooled?.total ?? NaN, between), 9);
      expect(v?.source.kind === 'learned' && v.source.noData, rl).toBe(true);
      if (v?.source.kind === 'learned') {
        expect(Object.keys(v.source.used)).toContain(ref(TRACK, 'toy.loss'));
        expect(Object.keys(v.source.used)).toContain(ref(POP, 'toy.loss.raceLengthBetween'));
      }
      expect(result.noData).toContain(ref(TRACK, `toy.loss#${rl}`));
    }
    // the setting with sessions is learned from them
    const full = result.values[TRACK]?.['toy.loss#full'];
    expect(full?.source.kind === 'learned' && full.source.noData).toBeFalsy();
  });
});
