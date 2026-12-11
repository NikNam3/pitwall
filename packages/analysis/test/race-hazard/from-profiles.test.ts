// `raceHazardFromProfiles` (race model, Plan 2 task C4; C3, C39, C43, C62a, C62b, C62c; R68): the remaining race's SC
// and VSC chances per lap from the refined rates (`race-hazard-refined`, the unit aggregate, read for the track role's
// profile through `profileFor`), the track file's lap-1 and by-fraction shape normalised to them, and the durations
// from the refined `scLaps` / `vscLaps`; the same type as the unit's output (`RaceHazard`).
//
// The refined outputs are fixtures (C84): M8 builds the real ones in parallel; their shape is F8's `race-hazard-refined`
// skeleton (`RaceHazardRefined`: per profile, per key, a `ProfileValue`). The run snapshot (`view.profiles.values`)
// holds other numbers for the same keys, so a path that reads the snapshot instead of the refined output fails (C43).
//
// What the plan leaves open is not pinned here (see the report): which laps the normalisation averages over, whether
// the lobby factor still applies, and the duration pmf's shape. The tests hold for any normalisation that scales the
// file's shape by one factor per condition: a flat file gives the rate itself; the file's ratios between laps stay;
// the file's absolute numbers do not matter; the output is linear in the refined rate. The lobby is `standard`
// (factor 1) throughout.
import {
  known,
  RACE_LENGTHS,
  unknown,
  type Association,
  type EntryKey,
  type Known,
  type ProfileId,
  type ProfilesView,
  type ProfileValue,
  type RaceLength,
  type TrackHazard,
} from '@pitwall/domain';
import { asOfNow, type DeepReadonly, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { engineView } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { raceHazardFromProfiles } from '../../src/race-hazard/from-profiles.ts';
import { RACE_HAZARD_REFINED, type RaceHazardRefined } from '../../src/race-hazard/index.ts';
import { withEstimatorOutputs } from '../shared/race-model/support.ts';
import { chanceOn, HAZARD, TRACK, trackWith } from './support.ts';

/** The track role's profile in these views, and another track's that no role names. */
const OWN: ProfileId = 'track:3';
const OTHER: ProfileId = 'track:9';

const ASSOCIATION: Association = { track: OWN, car: [], tyre: {}, aiDriver: [], humanDriver: [] };

/** A value no correct path reads: every key the test does not mean to be read holds it. */
const WRONG = 0.09;

type Refined = { sc: number; vsc: number; scLaps: number; vscLaps: number };

const REFINED: Refined = { sc: 0.02, vsc: 0.008, scLaps: 4, vscLaps: 2 };

/**
 * One profile's refined values of `race-hazard`'s entries: the rates at setting `rl` (`<key>#<rl>`, or the pooled key
 * for 'unknown', R68) are `r`'s; every other setting's and the pooled one hold `WRONG`.
 */
function hazardValues(r: Refined, rl: RaceLength | 'unknown'): Record<EntryKey, ProfileValue> {
  const values: Record<EntryKey, ProfileValue> = {
    'race-hazard.scLaps': pv(r.scLaps, 1),
    'race-hazard.vscLaps': pv(r.vscLaps, 0.5),
  };
  for (const [key, rate] of [['race-hazard.sc', r.sc], ['race-hazard.vsc', r.vsc]] as const) {
    values[key] = pv(rl === 'unknown' ? rate : WRONG, 0.005);
    for (const s of RACE_LENGTHS) values[`${key}#${s}`] = pv(s === rl ? rate : WRONG, 0.005);
  }
  return values;
}

/** `race-hazard-refined`'s output (F8's shape): `own` for the track role's profile, `WRONG` everywhere for another track's. */
function refinedOutput(own: Record<EntryKey, ProfileValue>): Known<DeepReadonly<RaceHazardRefined>> {
  const other = Object.fromEntries(Object.keys(own).map((k) => [k, pv(k.endsWith('Laps') ? 9 : WRONG, 0.1)]));
  return known({ byProfile: { [OWN]: own, [OTHER]: other } }, 0);
}

/** The run snapshot in force: the track role names `OWN`; its unrefined values are `WRONG` (a path reading them fails, C43). */
function profilesView(association: Association = ASSOCIATION): EngineView['profiles'] {
  const unrefined = Object.fromEntries(Object.entries(hazardValues(REFINED, 'full')).map(([k]) => [k, pv(k.endsWith('Laps') ? 7 : WRONG, 0.1)]));
  const view: ProfilesView = { snapshot: 'A', association, values: { [OWN]: unrefined, [OTHER]: unrefined } };
  return known(view, 0);
}

type ViewOver = {
  total?: number;
  raceLength?: RaceLength | 'unknown';
  refined?: Refined;
  /** The refined output as given (overrides `refined`); `null` = none in the view. */
  output?: unknown;
  profiles?: EngineView['profiles'];
  track?: EngineView['track'];
};

/** A race on the grid (no session-phase span yet: from lap 1, C14) of `total` laps, the lobby's SC setting `standard`. */
function view({ total = 20, raceLength = 'full', refined = REFINED, output, profiles = profilesView(), track = TRACK }: ViewOver = {}): EngineView {
  const out = output === undefined ? refinedOutput(hazardValues(refined, raceLength)) : output;
  return engineView({
    session: { totalLaps: total, settings: { safetyCar: 'standard', raceLength } },
    track,
    profiles,
    // every model estimator's `refined:<id>` output beside the aggregate, as the scheduler holds both (simulator switch Task B)
    outputs: withEstimatorOutputs(out === null ? new Map() : new Map([[RACE_HAZARD_REFINED, out]])),
  });
}

const hazardOn = (v: EngineView) => raceHazardFromProfiles(asOfNow(v), 'live');

const valueOf = (out: ReturnType<typeof raceHazardFromProfiles>) => {
  if (!out.known) throw new Error(`raceHazardFromProfiles: unknown (${out.reason})`);
  return out.value;
};

/** A hazard whose lap 1 and every bin hold one chance per condition: its shape is flat. */
const FLAT: TrackHazard = {
  races: 4,
  lapOne: { sc: 0.3, vsc: 0.2 },
  byFraction: [
    { upTo: 0.5, sc: 0.3, vsc: 0.2 },
    { upTo: 1, sc: 0.3, vsc: 0.2 },
  ],
  durationLaps: { sc: [0.25, 0.25, 0.25, 0.25], vsc: [1] },
};

/** `HAZARD` with every chance times `k`: the same shape, other absolute numbers. */
const scaled = (h: TrackHazard, k: number): TrackHazard => ({
  ...h,
  lapOne: { sc: h.lapOne.sc * k, vsc: h.lapOne.vsc * k },
  byFraction: h.byFraction.map((b) => ({ upTo: b.upTo, sc: b.sc * k, vsc: b.vsc * k })),
});

const fileOf = (h: TrackHazard): EngineView['track'] => trackWith(known({ value: h, source: 'test' }, 0));

const mean = (pmf: readonly number[]): number => pmf.reduce((s, p, i) => s + p * (i + 1), 0);

describe('raceHazardFromProfiles: the same type as the unit (RaceHazard)', () => {
  it('same type: per remaining lap from 1 to totalLaps an SC and a VSC chance, two duration pmfs, nothing active, the lobby factor', () => {
    const out = valueOf(hazardOn(view({ total: 20 })));
    expect(out.byLap.map((l) => l.lap)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    for (const l of out.byLap) {
      expect(l.sc, `lap ${l.lap} sc`).toBeGreaterThanOrEqual(0);
      expect(l.sc, `lap ${l.lap} sc`).toBeLessThanOrEqual(1);
      expect(l.vsc, `lap ${l.lap} vsc`).toBeGreaterThanOrEqual(0);
      expect(l.vsc, `lap ${l.lap} vsc`).toBeLessThanOrEqual(1);
    }
    for (const kind of ['sc', 'vsc'] as const) {
      const pmf = out.durationLaps[kind];
      expect(pmf.length, kind).toBeGreaterThan(0);
      for (const p of pmf) expect(p, kind).toBeGreaterThanOrEqual(0);
      expect(pmf.reduce((s, p) => s + p, 0), kind).toBeCloseTo(1, 9);
    }
    expect(out.active).toBeNull();
    expect(out.lobbyFactor).toBe(1);
    expect(Object.keys(out).sort()).toEqual(['active', 'byLap', 'durationLaps', 'lobbyFactor']);
  });
});

describe('raceHazardFromProfiles: the rates are the refined ones, the shape is the file’s', () => {
  it('a flat file gives every lap the refined rate itself', () => {
    const out = valueOf(hazardOn(view({ track: fileOf(FLAT) })));
    for (const l of out.byLap) {
      expect(l.sc, `lap ${l.lap} sc`).toBeCloseTo(REFINED.sc, 12);
      expect(l.vsc, `lap ${l.lap} vsc`).toBeCloseTo(REFINED.vsc, 12);
    }
  });

  it('keeps the file’s lap-1 and by-fraction shape: each lap’s chance over lap 1’s is the file’s ratio', () => {
    const total = 20;
    const out = valueOf(hazardOn(view({ total })));
    const first = out.byLap[0]!;
    for (const l of out.byLap) {
      for (const kind of ['sc', 'vsc'] as const) {
        const fileRatio = chanceOn(HAZARD, l.lap, total, kind) / chanceOn(HAZARD, 1, total, kind);
        expect(l[kind] / first[kind], `lap ${l.lap} ${kind}`).toBeCloseTo(fileRatio, 9);
      }
    }
  });

  it('does not use the file’s absolute numbers: the file’s chances times 3 give the same output', () => {
    const once = valueOf(hazardOn(view({ track: fileOf(HAZARD) })));
    const thrice = valueOf(hazardOn(view({ track: fileOf(scaled(HAZARD, 3)) })));
    once.byLap.forEach((l, i) => {
      expect(thrice.byLap[i]!.sc, `lap ${l.lap} sc`).toBeCloseTo(l.sc, 12);
      expect(thrice.byLap[i]!.vsc, `lap ${l.lap} vsc`).toBeCloseTo(l.vsc, 12);
    });
  });

  it('is linear in the refined rate: twice the SC rate doubles every lap’s SC chance and leaves the VSC’s', () => {
    const base = valueOf(hazardOn(view()));
    const twice = valueOf(hazardOn(view({ refined: { ...REFINED, sc: 2 * REFINED.sc } })));
    base.byLap.forEach((l, i) => {
      expect(twice.byLap[i]!.sc, `lap ${l.lap} sc`).toBeCloseTo(2 * l.sc, 12);
      expect(twice.byLap[i]!.vsc, `lap ${l.lap} vsc`).toBeCloseTo(l.vsc, 12);
    });
  });
});

describe('raceHazardFromProfiles: durations from the refined scLaps and vscLaps', () => {
  it('each duration pmf’s mean is its refined mean duration in laps', () => {
    for (const r of [REFINED, { ...REFINED, scLaps: 6.5, vscLaps: 1.2 }]) {
      const out = valueOf(hazardOn(view({ refined: r })));
      expect(mean(out.durationLaps.sc), `scLaps ${r.scLaps}`).toBeCloseTo(r.scLaps, 2);
      expect(mean(out.durationLaps.vsc), `vscLaps ${r.vscLaps}`).toBeCloseTo(r.vscLaps, 2);
    }
  });
});

describe('raceHazardFromProfiles: values per role through profileFor, from the refined output (C39, C43)', () => {
  it('reads the profile the association names for the track role', () => {
    const own = valueOf(hazardOn(view({ track: fileOf(FLAT) })));
    expect(own.byLap[0]!.sc).toBeCloseTo(REFINED.sc, 12);
    // the association names the other track: its refined values (`WRONG`) are read instead
    const other = valueOf(hazardOn(view({ track: fileOf(FLAT), profiles: profilesView({ ...ASSOCIATION, track: OTHER }) })));
    expect(other.byLap[0]!.sc).toBeCloseTo(WRONG, 12);
  });

  it('reads the race’s own race-length setting (`<key>#<rl>`), a session with the setting unknown the pooled key (R68)', () => {
    for (const rl of [...RACE_LENGTHS, 'unknown'] as const) {
      const out = valueOf(hazardOn(view({ raceLength: rl, track: fileOf(FLAT) })));
      expect(out.byLap[0]!.sc, rl).toBeCloseTo(REFINED.sc, 12);
      expect(out.byLap[0]!.vsc, rl).toBeCloseTo(REFINED.vsc, 12);
    }
  });
});

describe('raceHazardFromProfiles: unknown → unknown (C3, C62b)', () => {
  it('no track file → unknown, as the unit (notApplicable)', () => {
    expect(hazardOn(view({ track: unknown('notApplicable') }))).toEqual(unknown('notApplicable'));
  });

  it('a track file without a hazard → unknown', () => {
    const base = TRACK;
    if (!base.known) throw new Error('TRACK unknown');
    const noHazard: EngineView['track'] = known({ ...base.value, defaults: { ...base.value.defaults, hazard: unknown('notApplicable') } }, 0);
    expect(hazardOn(view({ track: noHazard })).known).toBe(false);
  });

  it('no run snapshot (`view.profiles` unknown) → unknown', () => {
    expect(hazardOn(view({ profiles: unknown('notApplicable') })).known).toBe(false);
  });

  it('no refined output in the view, or an unknown one → unknown', () => {
    expect(hazardOn(view({ output: null })).known).toBe(false);
    expect(hazardOn(view({ output: unknown('notApplicable') })).known).toBe(false);
  });

  it('an unknown refined rate or duration → unknown', () => {
    for (const key of ['race-hazard.sc#full', 'race-hazard.vsc#full', 'race-hazard.scLaps', 'race-hazard.vscLaps']) {
      const values = { ...hazardValues(REFINED, 'full'), [key]: pv(null, 0) };
      expect(hazardOn(view({ output: refinedOutput(values) })).known, key).toBe(false);
    }
  });

  it('the track role’s profile absent from the refined output → unknown', () => {
    const out: Known<DeepReadonly<RaceHazardRefined>> = known({ byProfile: { [OTHER]: hazardValues(REFINED, 'full') } }, 0);
    expect(hazardOn(view({ output: out })).known).toBe(false);
  });
});
