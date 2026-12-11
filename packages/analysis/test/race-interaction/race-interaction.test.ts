// `race-interaction` (SP4.3a spec 5.4, 5.5; plan Task 12): the pass curve per AI-difficulty band (a logistic per braking
// zone in pace advantage with its cap and wet factor), the DRS pass factor and straight gain, the minimum following gap,
// the O14 values and dirty air. A quick calculator (C31) at cadence `lapCompleted`; its scheduled run is its "as of"
// form at the current frame (`raceInteractionAsOf(asOfNow(view))`, spec 6.1).
//  - `followingEpisodes(history, track, config)`: per follower and leader, the braking zones the follower passed while
//    held, each with its pace advantage, DRS (relative: only where the car ahead is not itself in DRS range of its car
//    ahead), wet and whether it passed there; laps `excludedLap` leaves out give no zone (C43: the fit and the
//    calculator share the filter).
//  - `excludedLap(lap, ctx)`: the spec 5.5 filter: lap 1, in- and out-laps, SC and VSC laps, laps in a formation span
//    (membership, C26), a car with aero damage (wings) of 10 % or more.
//  - Simulator switch Task H (R92): the pass curve of a pair is the profiles' (`passCurveFromProfiles`, math §2.8), so
//    the unit keeps no curve of its own: no calibration prior, no per-race refit with shrinkage, no priors entries.
//    Every band's curve is the config's default curve with the default source; the session's band still counts this
//    race's following episodes and passes (observations); the DRS and gap parameters stay the config's.
//  - Outside the race and qualifying phases (`weekend-phase` row): `band`, `heldLossMsPerLap` and `rejoinPushBackMs` are
//    `notApplicable`; the qualifying row is `qualifying.test.ts`'s (SP4.3d2 Task 6).
import { carId, known, unknown, type LapRecord, type PassCurve, type PriorsSnapshot } from '@pitwall/domain';
import { projectionLengths } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { lap } from '../../../../test-support/builders/index.ts';
import { raceInteractionCalculator } from '../../src/race-interaction/calculator.ts';
import * as unit from '../../src/race-interaction/index.ts';
import {
  excludedLap,
  followingEpisodes,
  RACE_INTERACTION,
  RACE_INTERACTION_CONFIG,
  type FollowingEpisode,
  type LapFilterCtx,
} from '../../src/race-interaction/index.ts';
import { guardedQuick, PRACTICE } from '../situated.ts';
import { CALCULATORS, loadUnitFolders } from '../units.ts';
import { cutAt, laps, projectionOf, raceView, scene, TRACK, type Scene } from './scene.ts';

const calc = guardedQuick(raceInteractionCalculator);
const CONFIG = RACE_INTERACTION_CONFIG.defaults;
// Ported in SP4.3b Task 10 (the fitted DRS factor, R31 reversed): the curve carries `drsFactor`, its prior the config's `drsPassFactor`.
const DEFAULT_CURVE: PassCurve = {
  level: CONFIG.passLevel,
  slopePerMs: CONFIG.passSlopePerMs,
  cap: CONFIG.passCap,
  wetFactor: CONFIG.wetFactor,
  drsFactor: CONFIG.drsPassFactor,
};

/** A calibration set `league` of 3 sources holding a pass curve under the old priors keys: nothing reads it any more. */
const LEAGUE: PriorsSnapshot = {
  fingerprint: 'fp-league',
  setId: 'league',
  setName: 'league',
  sources: 3,
  entries: { 'raceInteraction.passLevel.b0': known(-1.5, 0), 'raceInteraction.passSlope.b0': known(0.006, 0) },
};

/** Car 1 starts 0.4 s behind car 0 and gains 0.1 s a lap: it is held, then passes about lap 4; car 2 runs alone 10 s back. */
const FOLLOW: Scene = scene([
  { car: 0, startAt: 0, lapTimes: laps(8, 90_000) },
  { car: 1, startAt: 400, lapTimes: laps(8, 89_900) },
  { car: 2, startAt: 10_000, lapTimes: laps(8, 90_000) },
]);

const zonesOf = (episodes: readonly FollowingEpisode[], follower: number, leader: number) =>
  episodes.filter((e) => e.follower === carId(follower) && e.leader === carId(leader)).flatMap((e) => e.zones);
const passesOf = (episodes: readonly FollowingEpisode[]): number => episodes.flatMap((e) => e.zones).filter((z) => z.passed).length;

describe('race-interaction', () => {
  it('is the quick calculator race-interaction: its reads, cadence lapCompleted (C31, C41)', () => {
    expect(raceInteractionCalculator.id).toBe(RACE_INTERACTION);
    expect(RACE_INTERACTION).toBe('race-interaction');
    expect(raceInteractionCalculator.kind).toBe('quick');
    // no `decisions`: it reads no priors (Task H)
    expect([...raceInteractionCalculator.reads].sort()).toEqual(
      ['laps', 'miniSectors', 'pitStops', 'session', 'spans:car-status', 'spans:session-phase-race', 'spans:weekend-phase'].sort(),
    );
    expect(raceInteractionCalculator.cadence).toBe('lapCompleted');
  });

  it('owns the one DRS rule and the one close gap (SP4.3c Task 3, C43, C47): drsRangeMs 1000, drsFromLap 3, closeGapMs 3000', () => {
    expect([CONFIG.drsRangeMs, CONFIG.drsFromLap, CONFIG.closeGapMs]).toEqual([1_000, 3, 3_000]);
  });

  it('guarded view and behaviour-table completeness pick it up (C41, C44)', async () => {
    // the generic tests (guarded-view-completeness, behaviour-completeness) run over every registered unit
    expect(CALCULATORS.map((c) => c.id)).toContain(RACE_INTERACTION);
    const folder = (await loadUnitFolders()).find((f) => f.unit === RACE_INTERACTION);
    expect(Object.keys(folder?.table ?? {}).sort()).toEqual(['car-status', 'session-phase-race', 'weekend-phase']);
  });

  it('notApplicable outside the race phase (weekend-phase row)', () => {
    // ported in SP4.3d2 Task 6: qualifying has its own row (priors and defaults, `qualifying.test.ts`)
    const out = calc.compute(raceView(scene([]), { phase: PRACTICE }));
    expect(out.band).toEqual(unknown('notApplicable'));
    expect(out.heldLossMsPerLap).toEqual(unknown('notApplicable'));
    expect(out.rejoinPushBackMs).toEqual(unknown('notApplicable'));
  });

  it('the band follows aiDifficulty (62 → b0, 90 → b1)', () => {
    const at62 = calc.compute(raceView(FOLLOW, { aiDifficulty: 62 }));
    const at90 = calc.compute(raceView(FOLLOW, { aiDifficulty: 90 }));
    expect(at62.bands.map((b) => [b.fromDifficulty, b.toDifficulty])).toEqual([
      [0, 79],
      [80, 110],
    ]);
    expect(at62.band).toEqual(expect.objectContaining({ known: true, value: 0 }));
    expect(at90.band).toEqual(expect.objectContaining({ known: true, value: 1 }));
    // this race's episodes refine the session's band only
    expect(at62.bands[0]!.episodes).toBeGreaterThan(0);
    expect(at62.bands[1]!.episodes).toBe(0);
    expect(at90.bands[0]!.episodes).toBe(0);
    expect(at90.bands[1]!.episodes).toBe(at62.bands[0]!.episodes);
  });

  it('DRS straight gain is relative: two cars both in DRS range gain nothing on each other', () => {
    // a train: car 1 0.4 s behind car 0, car 2 0.4 s behind car 1, through the DRS zone before braking zone 0
    const train = scene([
      { car: 0, startAt: 0, lapTimes: laps(6, 90_000) },
      { car: 1, startAt: 400, lapTimes: laps(6, 90_000) },
      { car: 2, startAt: 800, lapTimes: laps(6, 90_000) },
    ]);
    const episodes = followingEpisodes(projectionOf(train), TRACK, CONFIG);
    const second = zonesOf(episodes, 1, 0).filter((z) => z.zone === 0);
    const third = zonesOf(episodes, 2, 1).filter((z) => z.zone === 0);
    expect(second.length).toBeGreaterThan(0);
    expect(third.length).toBeGreaterThan(0);
    // car 1 has DRS on car 0, which has no car within range ahead
    expect(second.some((z) => z.drs)).toBe(true);
    // car 1 is itself in DRS range of car 0: car 2's DRS gains nothing on it
    expect(third.every((z) => !z.drs)).toBe(true);
    // braking zone 1 has no DRS zone before it
    expect([...zonesOf(episodes, 1, 0), ...zonesOf(episodes, 2, 1)].filter((z) => z.zone === 1).every((z) => !z.drs)).toBe(true);
    // the config holds the one straight gain every car in range gets
    expect(calc.compute(raceView(train)).drsStraightGainMs).toBe(CONFIG.drsStraightGainMs);
  });

  describe('an episode across a stop, lap 1, SC/VSC or formation laps, or a car with ≥ 10 % aero damage is excluded', () => {
    const FORMATION = {
      machine: 'session-phase-race', id: 0, kind: 'formation', start: 0, end: 200_000, confirmed: true, detail: undefined, startFrame: 0, endFrame: 200_000,
    };
    const ctx: LapFilterCtx = { source: { history: { ...projectionOf(scene([])), spans: { 'session-phase-race': [FORMATION] } } }, config: CONFIG };
    const base = lap({ carId: carId(1), lapNumber: 5, completedAt: 450_000, frame: 450_000 });
    const damaged = (parts: Partial<Extract<LapRecord['damageAtEnd'], { known: true }>['value']>): LapRecord => ({
      ...base,
      damageAtEnd: known({ ...(base.damageAtEnd as Extract<LapRecord['damageAtEnd'], { known: true }>).value, ...parts }, 450_000),
    });

    it('excludedLap: lap 1, in- and out-laps, SC and VSC laps, formation laps, aero damage of 10 % or more', () => {
      expect(excludedLap(base, ctx)).toBe(false);
      expect(excludedLap({ ...base, lapNumber: 1 }, ctx)).toBe(true);
      expect(excludedLap({ ...base, inLap: true }, ctx)).toBe(true);
      expect(excludedLap({ ...base, outLap: true }, ctx)).toBe(true);
      expect(excludedLap({ ...base, scShare: 0.3 }, ctx)).toBe(true);
      expect(excludedLap({ ...base, vscShare: 0.5 }, ctx)).toBe(true);
      // the lap's frame lies in the formation span (membership, C26)
      expect(excludedLap({ ...base, lapNumber: 2, completedAt: 150_000, frame: 150_000 }, ctx)).toBe(true);
      expect(excludedLap(damaged({ frontLeftWingPct: 10 }), ctx)).toBe(true);
      expect(excludedLap(damaged({ rearWingPct: 25 }), ctx)).toBe(true);
      expect(excludedLap(damaged({ frontRightWingPct: 9 }), ctx)).toBe(false);
      // no aero damage: a gearbox or an engine does not change how a car follows
      expect(excludedLap(damaged({ gearboxPct: 50, enginePct: 40 }), ctx)).toBe(false);
    });

    it('a pass caused by a stop is no pass: the leader pits from 0.4 s ahead', () => {
      const stop = scene([
        { car: 0, startAt: 0, lapTimes: [...laps(4, 90_000), 98_000, 104_000, ...laps(2, 90_000)], inLaps: [5] },
        { car: 1, startAt: 400, lapTimes: laps(8, 90_000) },
      ]);
      const episodes = followingEpisodes(projectionOf(stop), TRACK, CONFIG);
      expect(zonesOf(episodes, 1, 0).length).toBeGreaterThan(0);
      expect(passesOf(episodes)).toBe(0);
    });

    it('a pass on lap 1 is no pass: car 1 passes car 0 early in lap 1, then car 0 closes in without passing', () => {
      const start = scene([
        { car: 0, startAt: 0, lapTimes: [90_000, ...laps(5, 89_700)] },
        { car: 1, startAt: 300, lapTimes: [88_000, ...laps(5, 90_000)] },
      ]);
      const episodes = followingEpisodes(projectionOf(start), TRACK, CONFIG);
      expect(zonesOf(episodes, 0, 1).length).toBeGreaterThan(0);
      expect(passesOf(episodes)).toBe(0);
    });
  });

  describe("each band's curve: the config's default, the pass curve being the profiles' (Task H; R92)", () => {
    it('without episodes: every band is the config default; the fixed values are the config\'s', () => {
      const out = calc.compute(raceView(scene([])));
      expect(out.bands).toHaveLength(2);
      for (const band of out.bands) {
        expect(band.curve).toEqual(DEFAULT_CURVE);
        expect([band.episodes, band.passes]).toEqual([0, 0]);
        expect(band.source).toEqual(expect.objectContaining({ kind: 'default', sessionShare: 0 }));
      }
      expect([out.drsPassFactor, out.drsStraightGainMs, out.minGapMs, out.dirtyAirMsPerLap]).toEqual([
        CONFIG.drsPassFactor, CONFIG.drsStraightGainMs, CONFIG.minGapMs, CONFIG.dirtyAirMsPerLap,
      ]);
      expect(out.heldLossMsPerLap).toEqual(expect.objectContaining({ known: true, value: CONFIG.heldLossMsPerLap }));
      expect(out.rejoinPushBackMs).toEqual(expect.objectContaining({ known: true, value: CONFIG.rejoinPushBackMs }));
    });

    it("this race's episodes are counted in the session's band; no curve moves with them, its source stays the default", () => {
      const episodes = followingEpisodes(projectionOf(FOLLOW), TRACK, CONFIG);
      const n = episodes.length;
      expect(n).toBeGreaterThan(0);
      expect(passesOf(episodes)).toBeGreaterThan(0);
      const out = calc.compute(raceView(FOLLOW));
      expect([out.bands[0]!.episodes, out.bands[0]!.passes]).toEqual([n, passesOf(episodes)]);
      expect([out.bands[1]!.episodes, out.bands[1]!.passes]).toEqual([0, 0]);
      for (const band of out.bands) {
        expect(band.curve).toEqual(DEFAULT_CURVE);
        expect(band.source).toEqual(expect.objectContaining({ kind: 'default', sessionShare: 0 }));
      }
    });

    it('a calibration set changes nothing: the unit reads no priors', () => {
      for (const s of [scene([]), FOLLOW]) expect(calc.compute(raceView(s, { priors: LEAGUE }))).toEqual(calc.compute(raceView(s)));
    });

    it('keeps no prior path: no shrinkage or candidate knob in its config, no priors entries in its exports', () => {
      expect(RACE_INTERACTION_CONFIG.defaults).not.toHaveProperty('shrinkEpisodes');
      expect(RACE_INTERACTION_CONFIG.defaults).not.toHaveProperty('candidateEpisodes');
      expect(unit).not.toHaveProperty('RACE_INTERACTION_PRIORS');
    });
  });

  it('rewind: after a flashback the output equals a run without the undone frames (C33)', () => {
    const target = 300_000;
    const cut = cutAt(FOLLOW, target);
    const rewound = raceView(cut, {
      sessionTime: target,
      delta: { before: projectionLengths(projectionOf(FOLLOW)), after: projectionLengths(projectionOf(cut)), rewound: { frameId: target, at: target } },
    });
    const fresh = calc.compute(raceView(cut, { sessionTime: target }));
    expect(calc.compute(rewound)).toEqual(fresh);
    // the undone frames held episodes: the run that kept them differs
    expect(calc.compute(raceView(FOLLOW))).not.toEqual(fresh);
  });
});
