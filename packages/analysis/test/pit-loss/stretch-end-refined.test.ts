// `pit-loss.stretchEnd`'s refined value (simulator switch Task J; R94; C3, C41, C43, C62a): `round:pit-loss.stretch-end`
// and `refined:pit-loss.stretch-end` through the shared factories, registered with pit-loss's others and joined into
// `pit-loss-refined`; their live triggers the crossings and the car-location spans the measurement reads. With no pit
// exit yet the refined value is the run snapshot's (known at lights out on every track); each exit the session shows
// (a race stop, a practice or qualifying garage out-lap) moves it toward what the exits show.
import type { EntryKey, Known, ProfileId, ProfileValue } from '@pitwall/domain';
import type { DeepReadonly, EngineView, ProfileValues, QuickCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { PIT_LOSS_LEVEL_CALCULATORS, pitLossRefinedCalculator } from '../../src/pit-loss/refined.ts';
import { refinedId, roundId, type LiveOutput } from '../../src/shared/refine/index.ts';
import { learned, num } from '../shared/refine/support.ts';
import { lapScatter, STRETCH_END, STRETCH_END_KEY, stretchPopulation, stretchView, type PlantedExit } from './stretch-support.ts';

const TRACK: ProfileId = 'track:3';

/** The unit's registered calculator `id`; the test fails when pit-loss registers none. */
const registered = (id: string): QuickCalculator<unknown> => {
  const c = PIT_LOSS_LEVEL_CALCULATORS.find((x) => x.id === id);
  if (c === undefined) throw new Error(`pit-loss registers no ${id}`);
  return c;
};

const value = <T>(k: Known<DeepReadonly<T>>): DeepReadonly<T> => {
  if (!k.known) throw new Error(`unknown output: ${k.reason}`);
  return k.value;
};

/** Runs the registered `round:` then `refined:` calculator on `view`, as the scheduler hands them on. */
const runBoth = (view: EngineView): { live: DeepReadonly<LiveOutput>; outputs: Map<string, unknown> } => {
  const roundOut = registered(roundId(STRETCH_END)).compute(view);
  const withRound = { ...view, outputs: new Map([...view.outputs, [roundId(STRETCH_END), roundOut]]) };
  const liveOut = registered(refinedId(STRETCH_END)).compute(withRound) as Known<DeepReadonly<LiveOutput>>;
  return { live: value<LiveOutput>(liveOut), outputs: new Map([...withRound.outputs, [refinedId(STRETCH_END), liveOut]]) };
};

const at = (values: DeepReadonly<ProfileValues>, profile: ProfileId, key: EntryKey): DeepReadonly<ProfileValue> => {
  const v = values[profile]?.[key];
  if (v === undefined) throw new Error(`no ${profile}|${key} in the output`);
  return v;
};

/** Track 3's snapshot value of the stretch's end 0.10 ± 0.04 with its round and session τ (ν 1000); the track population's catalogue values. */
const SNAPSHOT = { share: 0.1, total: 0.04, tauRound: 0.01, tauSession: 0.01 };
const VALUES: ProfileValues = {
  [TRACK]: {
    [STRETCH_END_KEY]: learned(SNAPSHOT.share, SNAPSHOT.total),
    [`${STRETCH_END_KEY}.tauRound`]: learned(SNAPSHOT.tauRound, 0),
    [`${STRETCH_END_KEY}.tauSession`]: learned(SNAPSHOT.tauSession, 0),
  },
  'track:population': stretchPopulation({ value: 0.1, spread: 0.08 }),
};

/** Three exits whose first crossing after the pit lane lies at a boundary at `share` (segment 8) of the lap, the clean laps scattered around it. */
const SHOWN = 0.16;
const PLAN = { segment: 8, share: SHOWN, lapShare: lapScatter(SHOWN) };
const raceExits: PlantedExit[] = [
  { car: 5, lap: 3, from: 'stop' },
  { car: 6, lap: 4, from: 'stop' },
  { car: 7, lap: 4, from: 'stop' },
];
const garageExits: PlantedExit[] = [
  { car: 5, lap: 2, from: 'garage' },
  { car: 6, lap: 3, from: 'garage' },
  { car: 7, lap: 4, from: 'garage' },
];

describe('refined:pit-loss.stretch-end (R94)', () => {
  it('is registered with its round calculator; it reruns on the crossings, the car-location spans and the profiles', () => {
    registered(roundId(STRETCH_END));
    const cadence = registered(refinedId(STRETCH_END)).cadence;
    expect(cadence !== undefined && typeof cadence === 'object' && 'onChange' in cadence ? [...cadence.onChange].sort() : cadence).toEqual(['miniSectors', 'profiles', 'spans:car-location']);
    expect(registered(refinedId(STRETCH_END)).reads).toEqual(expect.arrayContaining(['miniSectors', 'spans:car-location']));
  });

  it("no pit exit at lights out: the run snapshot's value, widened by its round and session level (kind 1), known", () => {
    const { live } = runBoth(stretchView({ values: VALUES, ...PLAN, laps: 0 }));
    const v = at(live.live, TRACK, STRETCH_END_KEY);
    expect(v.value.known).toBe(true);
    expect(num(v)).toBe(SNAPSHOT.share);
    expect(Math.abs(v.total / Math.hypot(SNAPSHOT.total, SNAPSHOT.tauRound, SNAPSHOT.tauSession) - 1)).toBeLessThan(0.003);
  });

  it('laps run but no car has left the pit lane: still the snapshot\'s value', () => {
    const { live } = runBoth(stretchView({ values: VALUES, ...PLAN, laps: 5 }));
    expect(num(at(live.live, TRACK, STRETCH_END_KEY))).toBe(SNAPSHOT.share);
  });

  it("a race's stops move it toward what they show", () => {
    const { live } = runBoth(stretchView({ values: VALUES, ...PLAN, exits: raceExits }));
    const v = num(at(live.live, TRACK, STRETCH_END_KEY));
    expect(v).toBeGreaterThan(SNAPSHOT.share);
    expect(v).toBeLessThanOrEqual(SHOWN + 1e-9);
  });

  it.each(['practice', 'qualifying'] as const)('%s: garage out-laps move it as stops do', (phase) => {
    const { live } = runBoth(stretchView({ values: VALUES, ...PLAN, exits: garageExits, phase }));
    const v = num(at(live.live, TRACK, STRETCH_END_KEY));
    expect(v).toBeGreaterThan(SNAPSHOT.share);
    expect(v).toBeLessThanOrEqual(SHOWN + 1e-9);
  });

  it("its τ entries and the population's values pass through from the snapshot unchanged", () => {
    const { live } = runBoth(stretchView({ values: VALUES, ...PLAN, exits: raceExits }));
    for (const key of [`${STRETCH_END_KEY}.tauRound`, `${STRETCH_END_KEY}.tauSession`]) expect(at(live.live, TRACK, key), key).toEqual(VALUES[TRACK]?.[key]);
    for (const [key, v] of Object.entries(VALUES['track:population'] ?? {})) expect(at(live.live, 'track:population', key), key).toEqual(v);
  });

  it('pit-loss-refined holds it: the unit reads refined:pit-loss.stretch-end and joins its live value', () => {
    expect(pitLossRefinedCalculator.reads).toContainEqual({ calculator: refinedId(STRETCH_END) });
    const view = stretchView({ values: VALUES, ...PLAN, exits: raceExits });
    const { live } = runBoth(view);
    // Q2 a: every round and refined calculator of the unit first, in its registered (chain) order, as the scheduler runs them
    const outputs = PIT_LOSS_LEVEL_CALCULATORS.reduce((acc, c) => new Map([...acc, [c.id, c.compute({ ...view, outputs: acc })]]), view.outputs);
    const out = value<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>(
      pitLossRefinedCalculator.compute({ ...view, outputs }) as Known<DeepReadonly<{ byProfile: Record<ProfileId, Record<EntryKey, ProfileValue>> }>>,
    );
    expect(out.byProfile[TRACK]?.[STRETCH_END_KEY]).toEqual(at(live.live, TRACK, STRETCH_END_KEY));
  });

  it('no profiles: unknown, with the reason (C3)', () => {
    const view = { ...stretchView({ values: VALUES, ...PLAN, exits: raceExits }), profiles: { known: false, reason: 'notApplicable' } as EngineView['profiles'] };
    expect((registered(refinedId(STRETCH_END)).compute(view) as Known<unknown>).known).toBe(false);
  });
});
