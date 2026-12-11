// R88, one observation rule in a run (run5 revision §1; review 2 A2, review 3 N2; C43, C62a "In a run"): every
// session observes every upstream level a term reads on its own laps, races included, so an estimator whose entries
// teach only races reads its levelReads' session values (this race's live value, a basis session's own) like every
// other estimator; `raceOnly`'s inference from `teaches` goes. Race mode alone declares `levelsAt: 'roundPush'` and
// reads its levelReads' round output (the round's push sessions').
//
// Toy level estimators over real catalogue keys (`support.ts`); the numbers are this file's own, never a research value.
import { describe, expect, it } from 'vitest';
import type { Known } from '@pitwall/domain';
import type { DeepReadonly, EngineView, Estimator, ProfileValues } from '@pitwall/engine/readers';
import { DRIVER_PACE_ESTIMATORS } from '../../../src/driver-pace/index.ts';
import { refinedCalculator, refinedId, roundCalculator, roundId, type LiveOutput, type RoundOutput } from '../../../src/shared/refine/index.ts';
import { association, driverSpan, fieldValues, fromScratch, laps, learned, num, refineView, stored, toyField, toyLevel, type ToyRead } from './support.ts';

type AnyEstimator = Estimator<unknown>;
const any = <S>(e: Estimator<S>): AnyEstimator => e as unknown as AnyEstimator;
const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};
const runBoth = (e: AnyEstimator, view: EngineView) => {
  const roundOut = roundCalculator(e).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(e.id), roundOut]]) };
  const liveOut = fromScratch(refinedCalculator(e, { live: ['laps'] }), withRound);
  const outputs = new Map([...withRound.outputs, [refinedId(e.id), liveOut]]);
  return { round: value<RoundOutput>(roundOut), live: value<LiveOutput>(liveOut), outputs };
};
const calcsOf = (e: AnyEstimator): string[] => refinedCalculator(e, { live: ['laps'] }).reads.flatMap((d) => (typeof d === 'object' ? [d.calculator] : []));

/** A race-only track entry (`pit-loss.laneMs.green` teaches races only) read against T, as every term downstream of T. */
const LANE = 'pit-loss.laneMs.green';
const raceOnlyToy = (seen?: ToyRead[]) =>
  any(toyLevel({ id: 'pit-loss.lane-loss-green', key: LANE, type: 'track', levelReads: ['session-levels.levels'], minus: [{ key: 'session-levels.base', of: (_p, s) => s.track }], ...(seen && { seen }) }));

const VALUES: ProfileValues = {
  ...fieldValues({ tTotal: 100 }),
  'track:3': {
    ...fieldValues({ tTotal: 100 })['track:3'],
    [LANE]: learned(20_000, 1000),
    [`${LANE}.tauRound`]: learned(500, 0),
    [`${LANE}.tauSession`]: learned(800, 0),
  },
  'track:population': { ...fieldValues()['track:population'], [LANE]: learned(20_000, 3000) },
};
/** A basis practice at T + 600 ms; this race's laps at T + 20 s (car 0, AI-driven). */
const PRACTICE = stored({ uid: 'fp1', laps: laps(0, 4, 100_600), spans: [driverSpan(0, 'ai', 0, 300)], association: association() });
const VIEW = refineView({ kind: 'race', laps: laps(0, 6, 120_000), values: VALUES, basis: [PRACTICE] });

describe('R88 in a run: a race-only estimator reads its levelReads\' session values (run5 revision §1)', () => {
  it("a race-only estimator's refined calculator reads its levelReads' refined outputs, never their round outputs (no raceOnly)", () => {
    const calcs = calcsOf(raceOnlyToy());
    expect(calcs).toContain(refinedId('session-levels.levels'));
    expect(calcs).not.toContain(roundId('session-levels.levels'));
  });

  it("its observation of this race reads this race's own T (refined:E's live), never the round's push T", () => {
    const e = runBoth(any(toyField()), VIEW);
    const eLive = num(e.live.live['track:3']?.['session-levels.base']);
    const eRound = num(e.round.round['track:3']?.['session-levels.base']);
    // the test tells the two apart: this race's laps stand 20 s above the basis practice's
    expect(Math.abs(eLive - eRound)).toBeGreaterThan(1);
    const seen: ToyRead[] = [];
    runBoth(raceOnlyToy(seen), { ...VIEW, outputs: e.outputs });
    const read = seen.filter((s) => s.profile === 'track:3' && s.key === 'session-levels.base').map((s) => s.value);
    expect(read).toContain(eLive);
    expect(read).not.toContain(eRound);
  });

  it('race mode reads the round output by its declared `levelsAt: roundPush`, not by its teaches', () => {
    const e = runBoth(any(toyField()), VIEW);
    const eRound = num(e.round.round['track:3']?.['session-levels.base']);
    const eLive = num(e.live.live['track:3']?.['session-levels.base']);
    const seen: ToyRead[] = [];
    const pushRead: AnyEstimator = { ...raceOnlyToy(seen), levelsAt: 'roundPush' };
    expect(calcsOf(pushRead)).toContain(roundId('session-levels.levels'));
    runBoth(pushRead, { ...VIEW, outputs: e.outputs });
    const read = seen.filter((s) => s.profile === 'track:3' && s.key === 'session-levels.base').map((s) => s.value);
    expect(read).toContain(eRound);
    expect(read).not.toContain(eLive);
  });

  it('a push-taught estimator declaring roundPush reads the round output too: the declaration decides, teaches never does', () => {
    const warm: AnyEstimator = {
      ...any(toyLevel({ id: 'tyre-warmup.lap-1', key: 'tyre-warmup.lap1', type: 'tyre', levelReads: ['session-levels.levels'], minus: [{ key: 'session-levels.base', of: (_p, s) => s.track }] })),
      levelsAt: 'roundPush',
    };
    expect(calcsOf(warm)).toContain(roundId('session-levels.levels'));
  });

  it('`driver-pace.race-mode` declares `levelsAt: roundPush`; no other estimator of the unit does', () => {
    const mode = DRIVER_PACE_ESTIMATORS.find((x) => x.id === 'driver-pace.race-mode');
    expect(mode?.levelsAt).toBe('roundPush');
    for (const x of DRIVER_PACE_ESTIMATORS.filter((y) => y.id !== 'driver-pace.race-mode')) expect(x.levelsAt, x.id).toBeUndefined();
  });
});
