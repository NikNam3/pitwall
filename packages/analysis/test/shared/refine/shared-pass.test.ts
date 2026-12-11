// M8c (race model Plan 2): the refined pass does its per-value work once per pass, shared across the values of one
// estimator, with identical results. Each moving value's figures depend on its own profile and on the values outside the
// term it reads, never on another moving value, so a pass over every driver must give, to the bit, what a pass over
// that driver alone gives: every value, every spread, every level draw, in the round and in the refined output.
import { describe, expect, it } from 'vitest';
import type { Known, ProfileId } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../../src/shared/refine/index.ts';
import { association, driverSpan, driverWearValues, fieldValues, fromScratch, laps, merged, openDriverSpan, ref, refineView, stored, toyDriverWear, WEAR_TYRE_REF } from './support.ts';

type AnyEstimator = Estimator<unknown>;
const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};

const SLOTS = [0, 1, 2, 3, 4, 5];
const DRIVERS: ProfileId[] = SLOTS.map((s) => `driver:ai:${s + 5}`);
const ASSOC = association({ car: SLOTS.map((s) => `car:${s}`), aiDriver: DRIVERS, humanDriver: SLOTS.map(() => null) });
/** Driver i's laps: 4 + i laps at 100 + 2i ms (its sample's scale); spans AI over the whole session. */
const lapsOf = (from: number) => SLOTS.flatMap((s) => laps(s, 4 + s, 100 + 2 * s, from + 20 * s));
const spansOf = SLOTS.map((s) => driverSpan(s, 'ai', 0, 300, s));
const BASIS = [
  stored({ uid: 'fp1', laps: lapsOf(10), spans: spansOf, association: ASSOC }),
  stored({ uid: 'fp2', kind: 'practice', laps: SLOTS.flatMap((s) => laps(s, 3, 103 - s, 10 + 20 * s)), spans: spansOf, association: ASSOC }),
  stored({ uid: 'q1', kind: 'qualifying', laps: SLOTS.flatMap((s) => laps(s, 2, 99 + s, 10 + 20 * s)), spans: spansOf, association: ASSOC }),
];
const ALL = merged(fieldValues(), driverWearValues(DRIVERS));

/** Only driver `d`'s profile among the drivers, every other profile as in `ALL`. */
const onlyDriver = (d: ProfileId): ProfileValues => Object.fromEntries(Object.entries(ALL).filter(([p]) => !DRIVERS.includes(p) || p === d));

const viewOf = (values: ProfileValues, kind: 'practice' | 'race'): EngineView =>
  refineView({ kind, laps: lapsOf(400), open: SLOTS.map((s) => openDriverSpan(s, 'ai', 0, 10 + s)), spans: [], assoc: ASSOC, values, basis: BASIS });

const runBoth = (e: AnyEstimator, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), id: refinedId(e.id) };
};

describe('the refined pass shares its per-value work (M8c)', () => {
  for (const kind of ['race', 'practice'] as const) {
    for (const [name, est] of [
      ['with observations', toyDriverWear() as unknown as AnyEstimator],
      ['with an empty statistic', { ...(toyDriverWear() as unknown as AnyEstimator), measure: () => ({}) } as AnyEstimator],
    ] as const) {
      it(`${kind}, ${name}: every driver's values, spreads and level draws over all drivers equal those of a pass over that driver alone, to the bit`, () => {
        const joint = runBoth(est, viewOf(ALL, kind));
        // the fixture moves every driver, and (with observations) observes every driver in the basis and live
        expect(joint.live.levels.map((l) => l.ref).sort()).toEqual(DRIVERS.map((d) => ref(d, 'wear-factors.driver')).sort());
        if (name === 'with observations') {
          for (const d of DRIVERS) {
            const r = ref(d, 'wear-factors.driver');
            expect(joint.round.observations[r]?.length).toBe(3);
            expect(joint.live.levels.find((l) => l.ref === r)?.observations.length).toBe(4);
            expect(joint.live.levels.find((l) => l.ref === r)?.observations.every((o) => o.sensitivities[WEAR_TYRE_REF] !== undefined)).toBe(true);
          }
        }
        // every value reads values outside its term (the chain's general path): its own spread is below its total
        for (const d of DRIVERS) {
          const v = joint.live.live[d]?.['wear-factors.driver'];
          expect(v !== undefined && v.own < v.total).toBe(true);
        }
        for (const d of DRIVERS) {
          const alone = runBoth(est, viewOf(onlyDriver(d), kind));
          const r = ref(d, 'wear-factors.driver');
          expect(joint.round.round[d]).toStrictEqual(alone.round.round[d]);
          expect(Object.keys(joint.round.bySession).sort()).toEqual(Object.keys(alone.round.bySession).sort());
          for (const s of Object.keys(joint.round.bySession)) expect(joint.round.bySession[s]?.[d]).toStrictEqual(alone.round.bySession[s]?.[d]);
          expect(joint.round.observations[r]).toStrictEqual(alone.round.observations[r]);
          expect(joint.live.live[d]).toStrictEqual(alone.live.live[d]);
          expect(joint.live.next[d]).toStrictEqual(alone.live.next[d]);
          expect(joint.live.levels.find((l) => l.ref === r)).toStrictEqual(alone.live.levels.find((l) => l.ref === r));
          expect(joint.live.nextLevels.find((l) => l.ref === r)).toStrictEqual(alone.live.nextLevels.find((l) => l.ref === r));
        }
        // the values outside the term pass through unchanged
        expect(joint.live.live['tyre:16']).toBeUndefined();
      });
    }
  }
});
