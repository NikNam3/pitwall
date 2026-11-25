// The chain runner's per-setting count entries (race model Plan 2 Task M7a round 2; R43, R63, R68, R74, R76; review
// L5, M2, M7; supervisor ruling on implement round 1's Q2): rate levels live on the log-rate, so `raceLengthBetween`
// enters `settingPoolRate` on the log-rate scale; each setting's data-only estimate is finite for a zero-event setting;
// a setting with no exposure is noData as every per-setting value is. Synthetic sessions only (C84); planted rates come
// back, no research number is pinned.
import { describe, expect, it } from 'vitest';
import { settingPoolRate } from '@pitwall/analysis';
import { LEARN_HYPER_DEFAULTS, RACE_LENGTHS, type ProfileId, type RaceLength } from '@pitwall/domain';
import { runChain, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, countLaps, entry, num, rateToy, ref, toySession, type RateToyCall } from './support.ts';

const KEY = 'toy.rate';
const EST = 'toy-rate';
const POP: ProfileId = 'track:population';
const TRACKS: readonly ProfileId[] = ['track:0', 'track:1', 'track:2', 'track:4', 'track:5', 'track:6'];
/** Each track's planted rate factor: its full-race events per 40 laps are 2 × it, its short-race events 4 × it. */
const FACTOR: readonly number[] = [1, 1.5, 2, 1, 1.5, 2];
const factor = (t: number): number => FACTOR[t] ?? Number.NaN;
/** The declared default: 0.1 per lap ± 0.1 (on the log-rate: logSd = spread / value, as `race-hazard`'s prior). */
const DECLARED = { value: 0.1, spread: 0.1 };

const rateEntry = () => entry(KEY, 'track', { estimator: EST, kind: 1, unit: 'perLap', conditions: ['raceLength'], value: DECLARED.value, spread: DECLARED.spread, range: [0, 1] });

type Plan = { rl: RaceLength; races: number; laps: number; events: (track: number) => number };

/** Races on every track: per plan, `races` races of `laps` laps with `events(track)` events each. */
const sessionsOf = (plans: readonly Plan[]) => {
  let uid = 1;
  return TRACKS.flatMap((track, t) =>
    plans.flatMap((p) =>
      Array.from({ length: p.races }, () =>
        toySession({ uid: uid++, kind: 'race', raceLength: p.rl, track, slots: [{ ai: AI[0] as ProfileId, laps: countLaps(p.laps, p.events(t)) }] }),
      ),
    ),
  );
};

const runRate = (plans: readonly Plan[]): { result: ChainResult; log: RateToyCall[] } => {
  const log: RateToyCall[] = [];
  const result = runChain(chainInput({ estimators: [rateToy({ id: EST, key: KEY, log })], sessions: sessionsOf(plans), entries: [rateEntry()] }));
  return { result, log };
};

const logOf = (v: { value: { known: boolean; value?: number } } | undefined): number => Math.log(num(v));
/** A stored rate's spread on the log-rate (`rateSessionValue`'s convention: total = logSd · value). */
const logSdOf = (v: { value: { known: boolean; value?: number }; total: number } | undefined): number => (v?.total ?? Number.NaN) / num(v);

describe('runChain: per-setting count entries (R43, R68)', () => {
  it('a per-setting rate entry pools its settings on the log-rate toward the pooled rate with raceLengthBetween', () => {
    // twelve full races and twelve short ones per track, the short rate planted twice the full one
    const plans = (laps: number): Plan[] => [
      { rl: 'full', races: 12, laps, events: (t) => 2 * factor(t) },
      { rl: 'short', races: 12, laps, events: (t) => 4 * factor(t) },
    ];
    const { result, log } = runRate(plans(40));
    const groups = log.filter((c): c is Extract<RateToyCall, { fn: 'estimateGroup' }> => c.fn === 'estimateGroup');
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) expect(new Set(g.rl).size).toBe(1);
    const last = (rl: RaceLength) => groups.filter((g) => g.rl[0] === rl).at(-1);
    const between = num(result.values[POP]?.[`${KEY}.raceLengthBetween`]);

    TRACKS.forEach((track, t) => {
      const values = result.values[track] ?? {};
      const full = values[`${KEY}#full`];
      const short = values[`${KEY}#short`];
      const pooled = values[KEY];
      // each setting comes back within its spread of its planted rate, on the log-rate
      expect(Math.abs(logOf(full) - Math.log((2 * factor(t)) / 40)), `${track} full`).toBeLessThan(3 * logSdOf(full));
      expect(Math.abs(logOf(short) - Math.log((4 * factor(t)) / 40)), `${track} short`).toBeLessThan(3 * logSdOf(short));
      // the pooled rate lies between the two settings
      expect(logOf(pooled)).toBeGreaterThan(logOf(full));
      expect(logOf(pooled)).toBeLessThan(logOf(short));

      // exactly settingPoolRate over the groups' per-session counts at each setting's τs, the parent once on the
      // log-rate, raceLengthBetween on the log-rate
      const r = settingPoolRate(
        (['full', 'short'] as const).map((rl) => {
          const g = last(rl);
          const tau = g?.taus[ref(track, KEY)];
          expect(tau, `${track} ${rl} τs`).toEqual({ round: num(values[`${KEY}#${rl}.tauRound`]), session: num(values[`${KEY}#${rl}.tauSession`]) });
          return { rl, sessions: g?.rates[ref(track, KEY)] ?? [], tau: tau ?? { round: Number.NaN, session: Number.NaN } };
        }),
        { logMean: Math.log(DECLARED.value), logSd: DECLARED.spread / DECLARED.value },
        between,
        LEARN_HYPER_DEFAULTS.nu,
      );
      expect(logOf(pooled)).toBeCloseTo(r.pooled.logMean, 6);
      expect(logOf(full)).toBeCloseTo(r.bySetting.full.logMean, 6);
      expect(logOf(short)).toBeCloseTo(r.bySetting.short.logMean, 6);
      expect((full?.own ?? Number.NaN) / num(full)).toBeCloseTo(r.bySetting.full.logSd, 6);
    });

    // raceLengthBetween is on the log-rate: half the exposure with the same events (every rate doubled) leaves it unchanged
    const doubled = runRate(plans(20)).result;
    expect(num(doubled.values[POP]?.[`${KEY}.raceLengthBetween`])).toBeCloseTo(between, 6);
    for (const track of TRACKS) {
      const a = result.values[track] ?? {};
      const b = doubled.values[track] ?? {};
      expect(logOf(b[`${KEY}#short`]) - logOf(b[`${KEY}#full`])).toBeCloseTo(logOf(a[`${KEY}#short`]) - logOf(a[`${KEY}#full`]), 1);
    }
  });

  it('a zero-event setting with exposure gets a finite value', () => {
    const { result, log } = runRate([
      { rl: 'full', races: 10, laps: 40, events: (t) => 2 * factor(t) },
      { rl: 'short', races: 3, laps: 40, events: () => 0 },
    ]);
    const shortGroups = log.filter((c): c is Extract<RateToyCall, { fn: 'estimateGroup' }> => c.fn === 'estimateGroup' && c.rl[0] === 'short');
    expect(shortGroups.length).toBeGreaterThan(0);
    for (const track of TRACKS) {
      const values = result.values[track] ?? {};
      const short = values[`${KEY}#short`];
      expect(short?.value.known, track).toBe(true);
      expect(Number.isFinite(num(short)) && num(short) > 0, track).toBe(true);
      expect(Number.isFinite(short?.total) && (short?.total ?? 0) > 0, track).toBe(true);
      // no events pull the setting below the pooled rate; it learned from its own exposure, never noData
      expect(num(short)).toBeLessThan(num(values[KEY]));
      expect(short?.source.kind === 'learned' && short.source.noData).toBeFalsy();
      expect(result.noData).not.toContain(ref(track, `${KEY}#short`));
    }
  });

  it('an older session moves a rate\'s τs less than a newer one with the same counts', () => {
    // Round 3 ruling: the τ step's count likelihood weights each session's log-likelihood term by its age weight (as
    // every other statistic is weighted), its events and exposure raw. Every track: six rounds of two full races at its
    // planted rate; track:0 also one race with eight times its events, either as new as the rest or 730 days older.
    const runWith = (outlierDaysOld: number): ChainResult => {
      let uid = 1;
      const sessions = TRACKS.flatMap((track, t) => {
        const base = Array.from({ length: 12 }, (_, k) =>
          toySession({ uid: uid++, round: `${track}/r${Math.floor(k / 2)}`, kind: 'race', raceLength: 'full', track, slots: [{ ai: AI[0] as ProfileId, laps: countLaps(40, 2 * factor(t)) }] }),
        );
        if (t !== 0) return base;
        const outlier = toySession({ uid: uid++, round: `${track}/outlier`, daysOld: outlierDaysOld, kind: 'race', raceLength: 'full', track, slots: [{ ai: AI[0] as ProfileId, laps: countLaps(40, 16 * factor(t)) }] });
        return [...base, outlier];
      });
      return runChain(chainInput({ estimators: [rateToy({ id: EST, key: KEY, log: [] })], sessions, entries: [rateEntry()] }));
    };
    const tauTotal = (r: ChainResult): number => {
      const v = r.values[TRACKS[0] as ProfileId] ?? {};
      return Math.hypot(num(v[`${KEY}#full.tauRound`]), num(v[`${KEY}#full.tauSession`]));
    };
    const newer = runWith(0);
    const older = runWith(730);
    // the same counts: the older outlier is the only difference, so it alone can lower track:0's level spread
    expect(tauTotal(older)).toBeLessThan(tauTotal(newer));
    // the pooled key's τs (R77) weight it the same way
    const pooledTau = (r: ChainResult): number => {
      const v = r.values[TRACKS[0] as ProfileId] ?? {};
      return Math.hypot(num(v[`${KEY}.tauRound`]), num(v[`${KEY}.tauSession`]));
    };
    expect(pooledTau(older)).toBeLessThan(pooledTau(newer));
  });

  it('a setting with no exposure is the pooled value ± √(total² + between²), noData', () => {
    // the short races hold no lap of the track: exposure 0
    const { result } = runRate([
      { rl: 'full', races: 10, laps: 40, events: (t) => 2 * factor(t) },
      { rl: 'short', races: 3, laps: 0, events: () => 0 },
    ]);
    const between = num(result.values[POP]?.[`${KEY}.raceLengthBetween`]);
    for (const track of TRACKS) {
      const values = result.values[track] ?? {};
      const pooled = values[KEY];
      for (const rl of RACE_LENGTHS.filter((x) => x !== 'full')) {
        const v = values[`${KEY}#${rl}`];
        // the pooled rate, its spread widened on the log-rate by raceLengthBetween (R43, R76)
        expect(num(v), `${track} ${rl}`).toBeCloseTo(num(pooled), 9);
        expect(logSdOf(v), `${track} ${rl}`).toBeCloseTo(Math.hypot(logSdOf(pooled), between), 9);
        expect(v?.source.kind === 'learned' && v.source.noData, `${track} ${rl}`).toBe(true);
        if (v?.source.kind === 'learned') {
          expect(Object.keys(v.source.used)).toContain(ref(track, KEY));
          expect(Object.keys(v.source.used)).toContain(ref(POP, `${KEY}.raceLengthBetween`));
        }
        expect(result.noData).toContain(ref(track, `${KEY}#${rl}`));
      }
      const full = values[`${KEY}#full`];
      expect(full?.source.kind === 'learned' && full.source.noData).toBeFalsy();
    }
  });
});
