// `race-interaction`'s sensitivities are math §8.1's secants (R18; simulator switch IM2), each over the read's own
// spread, one-sided where a side leaves the read's declared range, shrunk where both do, through the one helper
// (`shared/refine/secant.ts`, C43):
// - a profile's pulled value to its population's value (a track's pass difficulty to the track population's, a
//   person's racecraft to driver defaults'), fitted in the same estimate (before: always central, a step of the
//   population's sd), watched at the helper (`secant-spy.ts`) and computed here from the recorded function;
// - a session's pass-difficulty observation to each AI follower's read racecraft it subtracts (before: the capped
//   logistic level's derivative in that follower's offsets), computed here from two observations at the read's points;
// - a driver's pooled racecraft to its tracks' read pass difficulty, and a track's pooled pass difficulty to each AI
//   follower's read racecraft it subtracts (R44) (IM3, IM2 Q2 a; C62a: a stored value holds its sensitivity to each
//   value it read; before: none), watched at the helper.
import { describe, expect, it, vi } from 'vitest';
import type { ProfileId, ValueRef } from '@pitwall/domain';
import { createRng, type Estimator, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { RACE_INTERACTION_ESTIMATORS } from '../../src/race-interaction/estimators.ts';
import type { SessionZones, ZoneRow } from '../../src/race-interaction/zones.ts';
import {
  expectEdgeSecant,
  expectSecant,
  expectSecants,
  movedPastEdge,
  oneSided,
  pastEdge,
  readOf,
  resetSecants,
  secantAt,
  type EdgeRead,
  type Read,
} from '../shared/refine/secant-spy.ts';
import { secantPoints } from '../shared/refine/secant.ts';
import {
  CTX,
  DIFFICULTY_KEY,
  DIFFICULTY_TAUS,
  DIFFICULTY_VALUES,
  estimatorOf,
  mergeValues,
  PASS_DIFFICULTY,
  RACECRAFT,
  RACECRAFT_KEY,
  RACECRAFT_VALUES,
  ref,
  SIM_FOLLOWERS,
  SIM_PERSON,
  simulateDifficulty,
  simulateRacecraft,
} from './estimator-support.ts';

vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));

const est = (id: string): Estimator<unknown> => estimatorOf(RACE_INTERACTION_ESTIMATORS, id);

const TRACK: ProfileId = 'track:3';
const TRACK_POPULATION: ProfileId = 'track:population';
const FOLLOWERS: readonly ProfileId[] = ['driver:ai:21', 'driver:ai:22'];

const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** `e`'s estimate of `s` reading `values` (its prior and its reads), the helper's calls recorded from its start. */
const estimateOf = (e: Estimator<unknown>, s: unknown, values: ProfileValues): ProfileValues => {
  const read = lookup(values);
  resetSecants();
  return e.estimate(s, read, read, CTX);
};

/** `e`'s statistic of the simulated sessions. */
const measured = (e: Estimator<unknown>, sessions: readonly unknown[]): unknown => sessions.map((x) => e.measure(x as never, CTX)).reduce((a, x) => e.combine(a, x), e.empty);

/** `trials` held zones of AI follower `profile` at `advantageMs`, the first `passes` of them passes. */
const zones = (profile: ProfileId, advantageMs: number, passes: number, trials: number): ZoneRow[] =>
  Array.from({ length: trials }, (_, i) => ({ profile, role: 'ai', advantageMs, drs: false, passed: i < passes }));

/** Sessions on `TRACK` (each its own round) holding `rows`. */
const zoneStat = (rows: readonly ZoneRow[], sessions = 2): SessionZones[] =>
  Array.from({ length: sessions }, (_, r) => ({ ref: { sessionUid: `z${r}` as never, weekendId: `w${r}` }, round: `w${r}`, weight: 1, track: TRACK, drivers: FOLLOWERS, rows }));

describe('race-interaction: a profile’s pulled value to its population’s is a §8.1 secant (R18; simulator switch IM2)', () => {
  it('pass difficulty: the track’s sensitivity to the track population’s value, over the population’s own spread within its range', () => {
    const sim = simulateDifficulty(createRng(21), 'sec');
    const values = sim.values as ProfileValues;
    const out = estimateOf(est(PASS_DIFFICULTY), measured(est(PASS_DIFFICULTY), sim.sessions), values);
    expect(Object.keys(out[TRACK]?.[DIFFICULTY_KEY]?.sensitivities ?? {}), 'the population’s secant').toContain(`${TRACK_POPULATION}|${DIFFICULTY_KEY}`);
    expect(expectSecants(out, lookup(values), [TRACK], [DIFFICULTY_KEY])).toBeGreaterThan(0);
  }, 300_000);

  it('racecraft: the person’s sensitivity to driver defaults’ value, over its own spread within its range', () => {
    const sim = simulateRacecraft(createRng(22), 'sec');
    const values = sim.values as ProfileValues;
    const out = estimateOf(est(RACECRAFT), measured(est(RACECRAFT), sim.sessions), values);
    expect(Object.keys(out[SIM_PERSON]?.[RACECRAFT_KEY]?.sensitivities ?? {}), 'the person’s pull toward driver defaults').toContain(`driver:defaults|${RACECRAFT_KEY}`);
    expect(expectSecants(out, lookup(values), [SIM_PERSON], [RACECRAFT_KEY])).toBeGreaterThan(0);
  }, 300_000);

  it('pass difficulty: a population value whose own spread passes its range’s lower edge gives the one-sided secant', () => {
    // an easy track (half its held zones passed at 500 ms), the track population's prior near the range's bottom (−1)
    const values = mergeValues(
      {
        [TRACK_POPULATION]: {
          [DIFFICULTY_KEY]: pv(-0.8, 0.8),
          [`${DIFFICULTY_KEY}.tauBetween`]: pv(0.5, 0),
          [`${DIFFICULTY_KEY}.tauRound`]: pv(DIFFICULTY_TAUS.round, 0.1 * DIFFICULTY_TAUS.round),
          [`${DIFFICULTY_KEY}.tauSession`]: pv(DIFFICULTY_TAUS.session, 0.1 * DIFFICULTY_TAUS.session),
          [`${DIFFICULTY_KEY}.tauRound.tauBetween`]: pv(0.5, 0),
          [`${DIFFICULTY_KEY}.tauSession.tauBetween`]: pv(0.5, 0),
        },
      },
      RACECRAFT_VALUES,
      Object.fromEntries(FOLLOWERS.map((d) => [d, { [RACECRAFT_KEY]: pv(0, 0.05) }])),
    );
    const rows = FOLLOWERS.flatMap((d) => zones(d, 500, 15, 30));
    const out = estimateOf(est(PASS_DIFFICULTY), zoneStat(rows), values);
    const population = readOf(`${TRACK_POPULATION}|${DIFFICULTY_KEY}` as ValueRef, out, lookup(values));
    expect(population, 'the population’s value').toBeDefined();
    expect(oneSided(population as Read), 'the population’s points one-sided').toBe(true);
    expect(Object.keys(out[TRACK]?.[DIFFICULTY_KEY]?.sensitivities ?? {}), 'the population’s secant').toContain(`${TRACK_POPULATION}|${DIFFICULTY_KEY}`);
    expect(expectSecants(out, lookup(values), [TRACK], [DIFFICULTY_KEY])).toBeGreaterThanOrEqual(1);
  });
});

describe('race-interaction: a driver’s pooled racecraft to its tracks’ read pass difficulty is a §8.1 secant (C62a; simulator switch IM3, IM2 Q2 a)', () => {
  // each session's racecraft fitted at its track's pass difficulty (`levelReads`, R40): the stored value names that read
  it('every driver’s stored racecraft (AI drivers and the person) names its track’s pass difficulty, the secant over that read’s own spread within its range', () => {
    const sim = simulateRacecraft(createRng(23), 'sec3');
    const values = sim.values as ProfileValues;
    const out = estimateOf(est(RACECRAFT), measured(est(RACECRAFT), sim.sessions), values);
    const drivers = Object.keys(sim.truth) as ProfileId[];
    const difficulty = readOf(ref(TRACK, DIFFICULTY_KEY), out, lookup(values));
    expect(difficulty, 'the track’s pass difficulty read').toBeDefined();
    expect(oneSided(difficulty as Read), 'the pass difficulty inside its range (central)').toBe(false);
    for (const p of drivers) {
      const got = out[p]?.[RACECRAFT_KEY]?.sensitivities[ref(TRACK, DIFFICULTY_KEY)];
      expect(got, `${p}: a sensitivity to its track’s pass difficulty`).toBeDefined();
      expectSecant(got as number, difficulty as Read, `${p} ${RACECRAFT_KEY} ← ${ref(TRACK, DIFFICULTY_KEY)}`);
    }
    expect(expectSecants(out, lookup(values), drivers, [RACECRAFT_KEY])).toBeGreaterThanOrEqual(drivers.length);
  }, 300_000);

  it('a pass difficulty whose own spread passes its range’s lower edge gives the one-sided secant', () => {
    const sim = simulateRacecraft(createRng(24), 'sec4');
    const driver = Object.keys(sim.truth)[0] as ProfileId;
    // an easy track, its read difficulty near the range's bottom (−1)
    const near: Read = { key: DIFFICULTY_KEY, x: -0.5, own: 0.05 };
    const edge = pastEdge(near);
    expect(edge, 'the pass difficulty’s range has a finite lower edge').toBeDefined();
    const values = mergeValues(sim.values as ProfileValues, { [TRACK]: { [DIFFICULTY_KEY]: pv(near.x, near.own) } });
    const e: EdgeRead = { profile: driver, key: RACECRAFT_KEY, ref: ref(TRACK, DIFFICULTY_KEY), holder: TRACK, readKey: DIFFICULTY_KEY, edge: edge as Read };
    expectEdgeSecant(estimateOf(est(RACECRAFT), measured(est(RACECRAFT), sim.sessions), movedPastEdge(values, e)), e);
  }, 300_000);
});

describe('race-interaction: a track’s pooled pass difficulty to each AI follower’s read racecraft is a §8.1 secant (C62a; R44 `subtracts`; simulator switch IM3)', () => {
  // each session's level fitted with each AI follower's learned racecraft subtracted: the stored value names those reads
  it('the track’s stored pass difficulty names every AI follower’s racecraft, each the secant over that read’s own spread within its range', () => {
    const sim = simulateDifficulty(createRng(25), 'sec5');
    const values = sim.values as ProfileValues;
    const out = estimateOf(est(PASS_DIFFICULTY), measured(est(PASS_DIFFICULTY), sim.sessions), values);
    for (const p of SIM_FOLLOWERS) {
      const got = out[TRACK]?.[DIFFICULTY_KEY]?.sensitivities[ref(p, RACECRAFT_KEY)];
      expect(got, `${p}: a sensitivity to its read racecraft`).toBeDefined();
      const r = readOf(ref(p, RACECRAFT_KEY), out, lookup(values));
      expect(r, `${p}: its racecraft read`).toBeDefined();
      expectSecant(got as number, r as Read, `${TRACK} ${DIFFICULTY_KEY} ← ${ref(p, RACECRAFT_KEY)}`);
    }
    expect(expectSecants(out, lookup(values), [TRACK], [DIFFICULTY_KEY])).toBeGreaterThanOrEqual(SIM_FOLLOWERS.length + 1);
  }, 300_000);

  it('a follower’s racecraft whose own spread passes its range’s upper edge gives the one-sided secant', () => {
    const [A, B] = FOLLOWERS as [ProfileId, ProfileId];
    // follower A near the racecraft range's top (3), B at the field's 0
    const near: Read = { key: RACECRAFT_KEY, x: 2.8, own: 0.05 };
    const edge = pastEdge(near);
    expect(edge, 'the racecraft’s range has a finite upper edge').toBeDefined();
    const values = mergeValues(DIFFICULTY_VALUES, RACECRAFT_VALUES, { [A]: { [RACECRAFT_KEY]: pv(near.x, near.own) }, [B]: { [RACECRAFT_KEY]: pv(0, 0.05) } });
    const rows = [...zones(A, 400, 25, 30), ...zones(B, 800, 12, 30)];
    const e: EdgeRead = { profile: TRACK, key: DIFFICULTY_KEY, ref: ref(A, RACECRAFT_KEY), holder: A, readKey: RACECRAFT_KEY, edge: edge as Read };
    expectEdgeSecant(estimateOf(est(PASS_DIFFICULTY), zoneStat(rows), movedPastEdge(values, e)), e);
  });
});

describe('race-interaction: a session’s pass difficulty to each follower’s read racecraft is a §8.1 secant (R18; simulator switch IM2)', () => {
  const [A, B] = FOLLOWERS as [ProfileId, ProfileId];
  const DIFFICULTY_REF = ref(TRACK, DIFFICULTY_KEY);
  const A_REF = ref(A, RACECRAFT_KEY);
  // two followers at different advantages and shares: the session's level moves with one follower's offset non-linearly
  const stat = (): SessionZones[] => zoneStat([...zones(A, 400, 9, 30), ...zones(B, 1000, 15, 30)], 1);

  /** The session's observation of the track's difficulty at follower A's read racecraft `x` (own spread `own`); B's 0. */
  const valueAt = (x: number, own: number): Extract<Observation, { kind: 'normal' }> => {
    const read: ReadValue = (profile, key) => (key !== RACECRAFT_KEY ? undefined : profile === A ? pv(x, Math.max(own, 0.05), own) : pv(0, 0.05));
    const o = est(PASS_DIFFICULTY).observe(stat(), read, CTX).values[DIFFICULTY_REF];
    if (o === undefined || o.kind !== 'normal') throw new Error('no normal observation');
    return o;
  };

  const cases: readonly { name: string; read: Read | undefined }[] = [
    { name: 'inside its range (central)', read: { key: RACECRAFT_KEY, x: 0.2, own: 0.3 } },
    { name: "its own spread past its range's edge (one-sided)", read: pastEdge({ key: RACECRAFT_KEY, x: 2.8, own: 0.1 }) },
  ];
  for (const c of cases) {
    it(`a racecraft ${c.name}: the secant of two observations at its points`, () => {
      expect(c.read, 'the racecraft’s range has a finite edge').toBeDefined();
      const r = c.read as Read;
      if (c.name.includes('one-sided')) expect(secantPoints(r.x, r.own, r.key)).toContain(0);
      const got = valueAt(r.x, r.own).sensitivities[A_REF];
      const want = secantAt((by) => valueAt(r.x + by, r.own).value, r);
      expect(got, 'a sensitivity to the racecraft').toBeDefined();
      expect(Math.abs((got as number) * (want.points[1] - want.points[0]) - want.rise), `${got} against the secant ${want.secant}`).toBeLessThanOrEqual(1e-9 * want.scale);
    });
  }
});
