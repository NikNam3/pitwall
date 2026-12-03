// The chain's human stage with a real estimator (B12FIX, the review of batch 12; C62a: an estimator is "same for learning,
// basis and live"; the cut, spec §2, R44, R46): the human stage hands `measure` every car's role frames as reference
// context, so a person's field reference holds the AI-driven laps (the AI drivers at the AI stage's values, fixed), as
// `observe` sees them in a run; what the stage learns stays persons and driver defaults only.
//
// Through the real chain (`runChain`) and the real `driver-pace.offset` estimator, on push sessions whose laps follow
// the one lap formula (`driverSession`, E11's support): a person drives slot 6 at a planted pace, every other slot is an
// AI driver at its declared default; the planted pace comes back. Synthetic sessions only, no data dir, no profile file,
// no storage (C84); no research number pinned (the planted numbers are this file's own).
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES, DRIVER_PACE_ESTIMATORS } from '@pitwall/analysis';
import { LEARN_HYPER_DEFAULTS, type ProfileId, type SessionRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { CTX as ANALYSIS_CTX, driverSession, driverValues, KEY, personOf } from '../../../../../packages/analysis/test/driver-pace/support.ts';
import { runChain, sessionName, type ChainInput, type ChainResult, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { fingerprint } from '../../../src/profiles/learn/spreads.ts';
import { AI, callsOf, chainInput, declaredOf, entry, field, recordingCache, toy, toySession, type ToyLog, type ToySession } from './support.ts';

const ID = 'driver-pace.offset';
const SLOT = 6;
/** Eight slots (four teams): enough AI cars for the person's field reference, small enough to run fast. */
const SLOTS = 8;
const PERSON: ProfileId = personOf(SLOT);

const offset = (): Estimator<unknown> => {
  const e = (DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === ID);
  if (e === undefined) throw new Error(`no estimator ${ID}`);
  return e;
};

/**
 * Stand-ins for the estimators `driver-pace.offset` reads (car-pace, tyre-pace, track-evolution): registered so the
 * chain orders it, learning nothing, so every read the lap formula holds is the run snapshot's planted value.
 */
const standIn = (id: string, reads: readonly string[] = []): Estimator<unknown> => ({
    id,
    unit: 'stand-in',
    entries: [],
    isolatedBy: 'nothing: a stand-in that learns no value',
    reads,
    ...(reads.length > 0 && { levelReads: reads }),
    kind: 'quick',
    version: 1,
    parents: {},
    measure: () => [],
    empty: [],
    combine: (a: unknown) => a,
    subtract: (a: unknown) => a,
    discount: (a: unknown) => a,
    estimate: () => ({}),
    fromValue: () => [],
    observe: () => ({ values: {}, blocks: [] }),
  });
const upstream = (): Estimator<unknown>[] => offset().reads.map((id) => standIn(id));
/** A stand-in reader of driver-pace.offset's session values (as the registry's trend and race-mode estimators), so the chain computes them. */
const reader = (): Estimator<unknown> => standIn('stand-in-offset-reader', [offset().id]);

const numOf =(v: { value: { known: boolean; value?: number } } | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('expected a known value');
  return v.value.value as number;
};

/** The run snapshot's values the lap formula holds (E11's `driverValues`, the one person of slot 6), else the bridge's declared defaults. */
const declared = (): ReadValue => {
  const values: ProfileValues = driverValues({ persons: [PERSON] });
  const fallback = declaredOf(ALL_ENTRIES);
  return (profile, key) => values[profile]?.[key] ?? fallback(profile, key);
};

const refOf = (i: number): SessionRef => ({ sessionUid: String(7000 + i), weekendId: 'w-b12' }) as SessionRef;

/**
 * One closed round of three push sessions (two practices, a qualifying): every slot an AI driver at its declared default
 * except slot 6, a person at `pace` (pctLap); no field level, no session level (the planted pace alone).
 */
function round(seed: number, pace: number): { chain: ChainSession[]; slices: DeepReadonly<SessionSlice>[] } {
  const rng = createRng(seed);
  const kinds = ['practice', 'practice', 'qualifying'] as const;
  const slices = kinds.map((kind, i) =>
    driverSession({ ref: `b12-${seed}-${i}`, round: 'r-b12', kind, index: i, rng, offsets: {}, slots: SLOTS, human: [SLOT], personPace: pace, startedAt: `2026-11-2${i}T10:00:00Z` }),
  );
  const chain = slices.map((slice, i) => ({ ref: refOf(i), slice, round: 'r-b12', open: false, gameVersion: null }));
  return { chain, slices };
}

const input = (sessions: readonly ChainSession[]): ChainInput => ({
  estimators: [...upstream(), offset(), reader()],
  sessions,
  hyper: LEARN_HYPER_DEFAULTS,
  excluded: () => false,
  declared: declared(),
  ctx: { ...ANALYSIS_CTX, hyper: LEARN_HYPER_DEFAULTS },
  stats: recordingCache(),
  entries: ALL_ENTRIES,
  rulesVersion: 'rules-b12',
});

/** Each session's observation of the person in a run: `observe` over the full slice (both roles), the run snapshot's values read. */
const observedInRun = (slices: readonly DeepReadonly<SessionSlice>[]): number[] => {
  const e = offset();
  const read = declared();
  return slices.map((slice) => {
    const o = e.observe(e.measure(slice, ANALYSIS_CTX), read, ANALYSIS_CTX).values[`${PERSON}|${KEY}`];
    if (o === undefined || o.kind !== 'normal') throw new Error('the run observes no person');
    return o.value;
  });
};

describe('the human stage with the real driver-pace.offset (B12FIX; C62a; spec §2, R44, R46)', () => {
  it("a person who is the only human in a session learns its driver-pace offset against the AI cars' laps, as `observe` in a run does", () => {
    for (const [seed, pace] of [
      [91, 0.008],
      [92, -0.006],
    ] as const) {
      const { chain, slices } = round(seed, pace);
      // what a run sees: each session's observation against every car's laps recovers the planted pace
      const run = observedInRun(slices);
      const runMean = run.reduce((a, b) => a + b, 0) / run.length;
      expect(Math.abs(runMean - pace), `run's observation ${runMean} vs planted ${pace}`).toBeLessThan(0.0015);
      // learning: the same estimator, the same reference
      const result: ChainResult = runChain(input(chain));
      const v = result.values[PERSON]?.[KEY];
      expect(v, 'the person has a learned value').toBeDefined();
      expect(v?.source.kind).toBe('learned');
      expect(result.noData, 'the person learned from its own laps').not.toContain(`${PERSON}|${KEY}`);
      expect(v?.source.kind === 'learned' ? v.source.sessions.map((s) => sessionName(s.ref)).sort() : []).toEqual(chain.map((s) => sessionName(s.ref)).sort());
      const learned = numOf(v);
      // the planted pace comes back (pulled a little toward driver defaults' 0, never to it)
      expect(Math.abs(learned - pace), `learned ${learned} vs planted ${pace}`).toBeLessThan(0.35 * Math.abs(pace));
      expect(Math.sign(learned)).toBe(Math.sign(pace));
      // learning and the run measure the person alike
      expect(Math.abs(learned - runMean), `learned ${learned} vs the run's ${runMean}`).toBeLessThan(0.35 * Math.abs(pace));
      // each session's own value (as in a run): the person's, observed
      for (const s of chain) {
        const own = result.bySession[sessionName(s.ref)]?.[PERSON]?.[KEY];
        expect(own, `the person's session value in ${sessionName(s.ref)}`).toBeDefined();
        expect(Math.sign(numOf(own))).toBe(Math.sign(pace));
      }
    }
  });

  it("the human stage learns no AI profile's value (the cut): every AI value is the AI stage's, whatever the person's laps", () => {
    const fast = runChain(input(round(93, 0.008).chain));
    const slow = runChain(input(round(93, -0.006).chain));
    const ai = Object.keys(fast.values).filter((p) => p.startsWith('driver:ai'));
    expect(ai.length).toBeGreaterThan(0);
    for (const p of ai) {
      for (const [k, v] of Object.entries(fast.values[p] ?? {})) {
        const w = slow.values[p]?.[k];
        expect(w, `${p} ${k}`).toBeDefined();
        // the AI stage's reference holds AI-driven laps only: a person's laps move no AI value
        expect(numOf(w), `${p} ${k}`).toBe(numOf(v));
        expect(w?.total).toBe(v.total);
        // provenance: the AI stage's statistic, never the human stage's
        if (v.source.kind !== 'learned') continue;
        for (const s of v.source.sessions) {
          const name = sessionName(s.ref);
          expect(s.stats, `${p} ${k} ${name}`).toBe(fast.statsFingerprints[`${ID}/${name}`]);
          expect(s.stats, `${p} ${k} ${name}`).not.toBe(fast.statsFingerprints[`${ID}/${name}/human`]);
        }
      }
    }
    // the person's value moved with its laps
    expect(numOf(fast.values[PERSON]?.[KEY])).toBeGreaterThan(numOf(slow.values[PERSON]?.[KEY]));
  });
});

describe('the human stage slice with toy estimators (B12FIX; the cut)', () => {
  it("the human stage's statistic holds every car's laps as reference context; the AI stage's AI-driven laps only", () => {
    const log: ToyLog = [];
    const stats = recordingCache();
    runChain(chainInput({ estimators: [toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log })], sessions: [toySession({ uid: 1, slots: field({ person: 1100 }) })], entries: [entry('toy.pace', 'driver', { estimator: 'toy-pace' })], stats }));
    const byStage = (stage: 'ai' | 'human'): ToySession[] =>
      [...stats.map.entries()].filter(([key]) => (JSON.parse(key) as unknown[])[5] === stage).flatMap(([, stat]) => stat as ToySession[]);
    const human = byStage('human');
    const aiStage = byStage('ai');
    expect(human.length).toBeGreaterThan(0);
    expect(aiStage.length).toBeGreaterThan(0);
    for (const s of human) {
      expect(Object.keys(s.cells)).toContain('driver:person:p');
      for (const d of AI) expect(Object.keys(s.cells), `${d} in the human stage's statistic`).toContain(d);
    }
    for (const s of aiStage) expect(Object.keys(s.cells)).not.toContain('driver:person:p');
    // what the stage learns: the person, no AI driver (its values the AI stage's)
    expect(callsOf(log, 'toy-pace', 'measure').length).toBe(2);
  });

  it('a human-stage statistic cached under the cut that dropped the AI frames is never read again (C32: the cache key moves with the slice)', () => {
    const log: ToyLog = [];
    const stats = recordingCache();
    const session = toySession({ uid: 1, slots: field({ person: 1100 }) });
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log });
    // the key the cut before B12FIX cached the human stage's statistic under, holding a stale statistic without AI laps
    const before = JSON.stringify([e.id, e.version, sessionName(session.ref), session.slice.feedCar, 'rules-test', 'human', fingerprint(JSON.stringify(session.slice.association))]);
    const stale: ToySession[] = [{ name: sessionName(session.ref), ref: session.ref, rl: 'full', w: 1, human: true, cells: { 'driver:person:p': { n: 6, sy: 6 * 9999, sx: 0, sxx: 0, sxy: 0 } } }];
    stats.set(before, stale);
    const result = runChain(chainInput({ estimators: [e], sessions: [session], entries: [entry('toy.pace', 'driver', { estimator: 'toy-pace' })], stats }));
    // measured afresh in both stages
    expect(callsOf(log, 'toy-pace', 'measure').map((c) => c.human).sort()).toEqual([false, true]);
    expect(numOf(result.values['driver:person:p']?.['toy.pace'])).toBeLessThan(5000);
  });
});
