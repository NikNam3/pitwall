// `pit-loss`'s sensitivities are math §8.1's secants (R18; simulator switch IM), each over the read's own spread,
// one-sided where a side leaves the read's declared range, shrunk where both do, through the one helper
// (`shared/refine/secant.ts`, C43):
// - the share noise's session observation to each lane loss it divides by (before: a step of 1e-6 × the lane loss),
//   computed here from two observations at the lane loss's points;
// - a track's pulled value to its parent (the population value, fitted in the same estimate) and to each read value its
//   own value rests on (the population held fixed), watched at the helper (`secant-spy.ts`) and computed here from the
//   recorded function.
import { describe, expect, it, vi } from 'vitest';
import { LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { edgeReadOf, expectEdgeSecant, expectSecants, movedPastEdge, pastEdge, resetSecants, secantAt, type Read } from '../shared/refine/secant-spy.ts';
import { onResult, secantPoints } from '../shared/refine/secant.ts';
import {
  estimatorOf,
  gauss,
  IN_LAP_SHARE,
  IN_LAP_SHARE_NOISE,
  LANE_LOSS,
  laneKey,
  laneNoiseValues,
  merged,
  populationValues,
  raceSlice,
  routineStops,
  SHARE_KEY,
  SHARE_NOISE_KEY,
  type PlantedStop,
} from './support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];
const LANE = laneKey('green');

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

const estimateOver = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], values: ProfileValues): ProfileValues => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  const read = lookup(values);
  resetSecants();
  return e.estimate(s, read, read, CTX);
};

/** Each track's three races of five routine green stops around its own lane loss (17 s ± 1.5 s between tracks, ± 300 ms a stop). */
const laneWorld = (): { sessions: DeepReadonly<SessionSlice>[]; values: ProfileValues } => {
  const rng = createRng(7);
  const sessions: DeepReadonly<SessionSlice>[] = [];
  for (const track of TRACKS) {
    const v = 17_000 + 1500 * gauss(rng);
    for (let k = 0; k < 3; k++) {
      const theta = v + 300 * gauss(rng) + 200 * gauss(rng);
      sessions.push(raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, track, stops: routineStops(theta, { jitter: () => 300 * gauss(rng) }) }));
    }
  }
  return { sessions, values: merged({ 'track:population': populationValues(LANE_LOSS('green'), { value: 17_000, spread: 3000 }) }, laneNoiseValues(300)) };
};

/**
 * Each track's three races of five routine green stops at its share (0.4 ± 0.12 between tracks) ± its share noise, the
 * stops' lane loss the track's learned one; its values the tracks' learned lane losses and share noises (the share's reads).
 */
const shareWorld = (): { sessions: DeepReadonly<SessionSlice>[]; values: ProfileValues } => {
  const rng = createRng(9);
  const sessions: DeepReadonly<SessionSlice>[] = [];
  const learned: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const track of TRACKS) {
    const share = Math.min(0.65, Math.max(0.25, 0.4 + 0.12 * gauss(rng)));
    const noise = 0.03 * Math.exp(0.3 * gauss(rng));
    const lane = Math.round(17_000 + 1500 * gauss(rng));
    learned[track] = { [LANE]: pv(lane, 300), [SHARE_NOISE_KEY]: pv(noise, noise / 10) };
    for (let k = 0; k < 3; k++) {
      const theta = share + 0.03 * gauss(rng) + 0.02 * gauss(rng);
      const stops = Array.from({ length: 5 }, (_, i): PlantedStop => ({ car: 4 + i, lap: 3 + i, laneMs: lane, share: theta + noise * gauss(rng) }));
      sessions.push(raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, track, stops }));
    }
  }
  const population = {
    'track:population': {
      ...populationValues(IN_LAP_SHARE, { value: 0.4, spread: 0.2 }),
      ...populationValues(IN_LAP_SHARE_NOISE),
      ...populationValues(LANE_LOSS('green'), { value: 17_000, spread: 3000 }),
    },
  };
  return { sessions, values: merged(population, laneNoiseValues(), learned) };
};

const CASES = [
  { id: LANE_LOSS('green'), key: LANE, world: laneWorld },
  { id: IN_LAP_SHARE, key: SHARE_KEY, world: shareWorld },
] as const;

describe('pit-loss: a pulled value’s sensitivities are §8.1 secants (R18; simulator switch IM)', () => {
  for (const c of CASES) {
    it(`${c.id}: to its parent and to each read value, over the read's own spread within its range`, () => {
      const w = c.world();
      const out = estimateOver(estimatorOf(c.id), w.sessions, w.values);
      expect(expectSecants(out, lookup(w.values), TRACKS, [c.key])).toBeGreaterThan(0);
      const refs = TRACKS.flatMap((t) => Object.keys(out[t]?.[c.key]?.sensitivities ?? {}));
      expect(refs, 'the population’s secant').toContain(`track:population|${c.key}`);
      expect(refs.some((r) => !r.startsWith('track:population|')), 'a read value’s secant').toBe(true);
    }, 300_000);

    it(`${c.id}: a read whose own spread passes its range's edge gives the one-sided secant`, () => {
      const w = c.world();
      const e = edgeReadOf(estimateOver(estimatorOf(c.id), w.sessions, w.values), lookup(w.values), [c.key]);
      expect(e, 'a read value with a finite range').toBeDefined();
      if (e === undefined) return;
      expectEdgeSecant(estimateOver(estimatorOf(c.id), w.sessions, movedPastEdge(w.values, e)), e);
    }, 300_000);
  }
});

describe('pit-loss: the share noise’s observation to the lane loss is a §8.1 secant (R18; simulator switch IM)', () => {
  const e = () => estimatorOf(IN_LAP_SHARE_NOISE);
  const stops: PlantedStop[] = [0.3, 0.34, 0.27, 0.31, 0.29, 0.36].map((share, i) => ({ car: 4 + i, lap: 3 + i, laneMs: 17_000, share }));
  const stat = () => e().measure(raceSlice({ uid: 'sn', track: 'track:3', stops }), CTX);
  const NOISE_REF: ValueRef = `track:3|${SHARE_NOISE_KEY}`;
  const LANE_REF: ValueRef = `track:3|${LANE}`;
  const base = shareWorld().values;

  /** The observation's value at the green lane loss `lane` (own spread `own`). */
  const valueAt = (lane: number, own: number): Extract<Observation, { kind: 'normal' }> => {
    const values = merged(base, { 'track:3': { [LANE]: pv(lane, Math.max(own, 300), own) } });
    const o = e().observe(stat(), lookup(values), CTX).values[NOISE_REF];
    if (o === undefined || o.kind !== 'normal') throw new Error('no normal observation');
    return o;
  };

  const cases: readonly { name: string; read: Read }[] = [
    { name: 'inside its range (central)', read: { key: LANE, x: 17_000, own: 400 } },
    { name: "its own spread past its range's edge (one-sided)", read: pastEdge({ key: LANE, x: 17_000, own: 400 }) as Read },
  ];
  for (const c of cases) {
    it(`a lane loss ${c.name}: the secant of two observations at its points`, () => {
      expect(c.read, 'the lane loss’s range has a finite edge').toBeDefined();
      if (c.name.includes('one-sided')) expect(secantPoints(c.read.x, c.read.own, c.read.key)).toContain(0);
      const got = valueAt(c.read.x, c.read.own).sensitivities[LANE_REF];
      const want = secantAt((by) => valueAt(c.read.x + by, c.read.own).value, c.read, onResult(NOISE_REF, valueAt(c.read.x, c.read.own).value));
      expect(got, 'a sensitivity to the lane loss').toBeDefined();
      expect(Math.abs((got as number) * (want.points[1] - want.points[0]) - want.rise), `${got} against the secant ${want.secant}`).toBeLessThanOrEqual(1e-9 * want.scale);
    });
  }
});
