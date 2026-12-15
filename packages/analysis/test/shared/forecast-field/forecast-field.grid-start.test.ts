// The grid start (SP4.3d2 Task 7, spec §7.2 calls 4, 8, 9; contract C3, C43, C50): `forecast-field`'s second entry,
// `buildGridStart(view, outputs, { laps, grid, fittedCompound })`, the one builder of the race's starting point on the
// grid (C50). Its order is the grid, its gaps `gridGapMsPerPlace` per place, every car on a fresh set, the fuel the
// entered laps at the shared burn (`planBurnKgPerLap`, C43); a car whose `fittedCompound` is `'free'` gets
// `start.freeCompound` (the DP chooses it), a car whose compound is unknown `start.odds` (config `rivalStartOdds`
// restricted to the compounds it has a fresh set of, where its sets are visible, each with `rival-stops`'
// `byStartCompound` window); each car's pace from `weekend-pace`; the weather from the next session's forecast
// (`nextForecast`) mapped onto laps by the grid leader's pace. `buildStartingPoint` on a race view before the leader's
// lap 2 builds through it with the race's order, each car's fitted compound, nothing free; in the race a car without a
// green race lap of its own keeps `weekend-pace`'s pace.
//
// How these tests read the interface (the test agent's decisions, Task 7):
// - the grid start's `lap` is 1 and the race is played from it to `laps` (`race-forecast`'s trace: laps 1 … laps);
// - a rival's tyre sets are visible where `tyre-model`'s `freshSets` are known (C43: availability is tyre-model's); a
//   compound with 0 fresh sets has no set; `rivalStartOdds` is read only through its effect (options summing to 1);
// - `weekend-pace`'s output is given as a plain `WeekendPace` (Task 6b's unit is written apart), under `WEEKEND_PACE`.
//
// Ported in the simulator switch (Task D; R92; reviews A9, B6): the grid start places every car at gap 0 in grid order
// (the gap per place is gone: the slot acts only through lap 1's start term); each car's slot is `gridSlotsOf`'s (the one
// owner, C43): before lights out its place in the grid order the builder is given, after it the `grid` facts (a pit-lane
// starter `null`). The qualifying view carries the empty run snapshot of its field (`withDeclaredProfiles`, R92), every
// car's sets (the game's usable lives) and the refined outputs as of it (`REFINED_AS_OF`).
import { ActualCompound, carId, IMPORTED, known, NOISE_COMPOUNDS, unknown, type CarId, type ForecastSample, type GridRecord, type Known, type LapRecord, type NoiseCompound, type RaceAssumptions, type RivalStop, type RivalStops, type SessionUid, type Span, type StartingPoint, type TyreSet, type WeekendPace } from '@pitwall/domain';
import { asOfNow, createRng, runAsOf, type AsOfView, type CalculatorId, type Projection } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { carState, engineView, history, lap } from '../../../../../test-support/builders/index.ts';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { DEGRADATION, type DegradationOutput } from '../../../src/degradation/index.ts';
import { DRIVER_NOISE } from '../../../src/driver-noise/index.ts';
import { LAP_CLASSES_CONFIG } from '../../../src/lap-classes/index.ts';
import { PER_LAP_RATE_CONFIG } from '../../../src/per-lap-rate/index.ts';
import { RACE_INTERACTION } from '../../../src/race-interaction/index.ts';
import { createRun, forecast, policiesIn, scenarioOf } from '../../../src/race-monte-carlo/scenarios.ts';
import { scoreAll } from '../../../src/race-monte-carlo/index.ts';
import { RIVAL_STOPS } from '../../../src/rival-stops/index.ts';
import { buildGridStart, buildStartingPoint, FORECAST_FIELD_CONFIG } from '../../../src/shared/forecast-field/index.ts';
import { burnPerLapKg } from '../../../src/shared/fuel-burn.ts';
import { TYRE_MODEL } from '../../../src/tyre-model/index.ts';
import { WEEKEND_PACE } from '../../../src/weekend-pace/index.ts';
import { carOf, mcInput, RIVAL_RULES, ZERO_HAZARD } from '../../race-monte-carlo/support.ts';
import { plainModelCar } from '../../tyre-model/support.ts';
import { openSpan } from '../../situated.ts';
import { arraysOf, generated, materialised, PARAMS, plainInteraction, plainNoise, plainWeekendPace, TRACK, upstreamOf, withProfilesOf } from './support.ts';

/** The race's laps as entered in the planning round. */
const LAPS = 40;
/** The qualifying session's cars: slots 0 … 5; ours 0 (the player) and 1 (the teammate). */
const CARS = 6;
const PLAYER = 0;
const TEAMMATE = 1;
/** The grid as `gridOf` would give it: car 2 on pole. */
const GRID: CarId[] = [2, 0, 3, 1, 4, 5].map(carId);
/** The grid leader's race pace (`weekend-pace`): 90 s a lap, 1.5 minutes. */
const LEADER_PACE_MS = 90_000;
const DRY: readonly NoiseCompound[] = ['soft', 'medium', 'hard'];

/** Per car `weekend-pace`'s pace: the leader's 90 s, the others slower, each its own sd. */
const PACE: Record<number, { paceMs: number; sdMs: number }> = {
  2: { paceMs: LEADER_PACE_MS, sdMs: 310 },
  0: { paceMs: 90_150, sdMs: 320 },
  3: { paceMs: 90_420, sdMs: 330 },
  1: { paceMs: 90_610, sdMs: 340 },
  4: { paceMs: 90_880, sdMs: 350 },
  5: { paceMs: 91_070, sdMs: 360 },
};

/** `weekend-pace`'s output: every car of `PACE` known, except `without`'s (`insufficientData`). */
function weekendPace(without: readonly number[] = [], at = 0): WeekendPace {
  const out: WeekendPace = {};
  for (const [car, p] of Object.entries(PACE)) {
    out[carId(Number(car))] = without.includes(Number(car)) ? unknown('insufficientData') : known({ ...p, source: 'qualifying', laps: 3 }, at);
  }
  return out;
}

/** Each car's start-compound windows: soft, medium, hard each its own, shifted by the car slot. */
function byStartCompound(car: number): NonNullable<RivalStop['byStartCompound']> {
  return {
    soft: { lowLap: 6 + car, midLap: 9 + car, highLap: 12 + car },
    medium: { lowLap: 12 + car, midLap: 17 + car, highLap: 22 + car },
    hard: { lowLap: 18 + car, midLap: 25 + car, highLap: 32 + car },
  };
}

/** `rival-stops`' qualifying row (Task 6): no stop seen, every car its `byStartCompound`. */
function rivalStops(): RivalStops {
  const out: RivalStops = {};
  for (let k = 0; k < CARS; k++) {
    out[carId(k)] = {
      owesStop: unknown('notApplicable'),
      window: unknown('notApplicable'),
      nextCompound: unknown('notApplicable'),
      basis: 'tyreLife',
      switchLap: unknown('notApplicable'),
      switchTo: unknown('notApplicable'),
      byStartCompound: byStartCompound(k),
    };
  }
  return out;
}

/**
 * The cars' fresh sets as `tyre-model` sees them: ours visible; car 2 no fresh hard; car 3 hidden (realism); car 4 no
 * fresh soft; car 5 every dry compound.
 */
const FRESH: Record<number, Partial<Record<NoiseCompound, number>> | 'hidden'> = {
  0: { soft: 3, medium: 2, hard: 2 },
  1: { soft: 3, medium: 2, hard: 2 },
  2: { soft: 2, medium: 1, hard: 0 },
  3: 'hidden',
  4: { soft: 0, medium: 2, hard: 1 },
  5: { soft: 2, medium: 2, hard: 2 },
};

/** A car's qualifying laps: four push laps of 95 s, fuel known (2 kg a lap, the builder's gain), car `k`'s own. */
function qualifyingLaps(k: number): LapRecord[] {
  return Array.from({ length: 4 }, (_, i) => {
    const n = i + 2;
    const at = n * 100_000 + k * 1_000;
    return lap({ carId: carId(k), lapNumber: n, lapTimeMs: 95_000 + k * 50, completedAt: at, visualCompound: 'soft', fuelAtStartKg: known(20 - 2 * i, at), fuelAtEndKg: known(18 - 2 * i, at), frame: Math.floor(at / 100) });
  });
}

/** The next session's (the race's) forecast: dry for 15 minutes, 80 % rain from 30 minutes on. */
const sample = (minutes: number, rainPct: number): ForecastSample => ({
  offsetMs: minutes * 60_000,
  weather: rainPct > 50 ? 'lightRain' : 'overcast',
  trackTempC: 30,
  trackTempTrend: 'flat',
  airTempC: 22,
  airTempTrend: 'flat',
  rainPct,
});
const RACE_FORECAST: ForecastSample[] = [sample(0, 0), sample(15, 0), sample(30, 80), sample(45, 80), sample(60, 80)];
/** This (qualifying) session's own forecast: rain everywhere, which the race's weather must not read. */
const OWN_FORECAST: ForecastSample[] = [sample(0, 100), sample(30, 100), sample(60, 100)];

/** A fresh dry set of `visualCompound` as TyreSets holds it (the game's usable life per compound), fitted where said. */
const drySet = (visualCompound: 'soft' | 'medium' | 'hard', fitted = false): TyreSet => ({
  actualCompound: visualCompound === 'soft' ? 'C3' : visualCompound === 'medium' ? 'C2' : 'C1',
  visualCompound,
  wearPct: 0,
  available: true,
  fitted,
  recommendedSession: 0,
  lifeSpanLaps: { soft: 16, medium: 25, hard: 35 }[visualCompound],
  usableLifeLaps: { soft: 14, medium: 22, hard: 32 }[visualCompound],
  lapDeltaMs: 0,
});
/**
 * Every car's sets at the qualifying's end: a soft fitted, a medium and a hard left, and the allocation's new inter and
 * wet sets, as the game's TyreSets packet lists them in every session (simulator switch TU3; ported in Task GN: the
 * race's forecast reaches a wet track, so the start association names the wet types and a rival may fit them, C62c).
 */
const DRY_SETS: TyreSet[] = [
  drySet('soft', true),
  drySet('medium'),
  drySet('hard'),
  { ...drySet('medium'), actualCompound: ActualCompound.inter, visualCompound: 'inter' },
  { ...drySet('medium'), actualCompound: ActualCompound.wet, visualCompound: 'wet' },
];

/** Every car's open car-driver span: our cars human, the rest AI (the role a car's frame belongs to, C39). */
const driverSpans = () => Array.from({ length: CARS }, (_, k) => openSpan('car-driver', k === PLAYER || k === TEAMMATE ? 'human' : 'ai', { car: k }));

/**
 * The qualifying's field as the live state named it (Participants): team `k`, AI driver id `30 + k`, our cars human
 * (driver id 255), every car on its fitted soft with `DRY_SETS`: the start association's slots and compounds (C62c).
 */
const qualifyingField = (ours: { sets: TyreSet[]; fittedIdx: number } = { sets: DRY_SETS, fittedIdx: 0 }) =>
  engineView({
    cars: Array.from({ length: CARS }, (_, k) =>
      carState({
        id: carId(k),
        identity: { teamId: k, raceNumber: k + 1, driverId: k === PLAYER || k === TEAMMATE ? 255 : 30 + k },
        tyres: { actualCompound: 'C3', visualCompound: 'soft', sets: known(k === PLAYER || k === TEAMMATE ? ours : { sets: DRY_SETS, fittedIdx: 0 }, 0) },
        updatedAt: { participants: 0 },
      }),
    ),
    session: { trackId: 26 },
    situation: { weekendPhase: { kind: 'qualifying', format: 'grandPrix', segment: 3 }, byMachine: { 'car-status': Array.from({ length: CARS }, (_, k) => openSpan('car-status', 'competing', { car: k })), 'car-driver': driverSpans() } } as never,
  });

/** The ended qualifying session's planning view (C62d): its `fixed.totalLaps` the entered laps, our cars 0 and 1. */
function qualifyingView(o: { nextForecast?: ForecastSample[]; weatherNow?: null } = {}): AsOfView {
  const status = Array.from({ length: CARS }, (_, k) => openSpan('car-status', 'competing', { car: k }));
  const view: AsOfView = {
    history: history({ laps: Array.from({ length: CARS }, (_, k) => qualifyingLaps(k)).flat().sort((a, b) => a.frame - b.frame) }),
    situation: { weekendPhase: { kind: 'qualifying', format: 'grandPrix', segment: 3 }, byMachine: { 'car-status': status, 'car-driver': driverSpans() } },
    frame: 'now',
    at: 900_000,
    config: {},
    priors: unknown('notApplicable'),
    drivers: Array.from({ length: CARS }, () => unknown('notApplicable')),
    profiles: unknown('notApplicable'),
    track: TRACK,
    basis: undefined,
    outputs: new Map(),
    fixed: {
      totalLaps: known(LAPS, 0),
      playerCar: known(carId(PLAYER), 0),
      teammateCar: known(carId(TEAMMATE), 0),
      aiDifficulty: known(90, 0),
      // ported at the group merge (simulator switch GM, Task H): the lobby's setting a real session has; a setting not
      // received leaves the lobby factor and so the race model unknown (C3)
      safetyCar: known('standard', 0),
      raceLength: 'unknown',
      carKeys: known(Array.from({ length: CARS }, (_, k) => ({ teamId: k, raceNumber: k + 1 })), 0),
      session: { sessionUid: '1' as SessionUid, weekendId: '0' },
      equalCars: unknown('notReceived'),
      setsNow: Array.from({ length: CARS }, () => known({ sets: DRY_SETS, fittedIdx: 0 }, 0)),
      weatherNow: o.weatherNow === null ? null : { weather: 'overcast', forecast: OWN_FORECAST, forecastAccuracy: 'perfect', nextForecast: o.nextForecast ?? RACE_FORECAST },
    },
  };
  return withProfilesOf(view, qualifyingField());
}

/** The refined and round calculators as of the qualifying view (`REFINED_AS_OF`, Task Q), computed once. */
let refinedOnce: ReadonlyMap<CalculatorId, unknown> | undefined;
const refinedOutputs = (): ReadonlyMap<CalculatorId, unknown> => (refinedOnce ??= runAsOf(REFINED_AS_OF, { ...qualifyingView(), outputs: new Map() }));

/**
 * The units' outputs on the qualifying view: plain values of their declared types; `weekend-pace` as given (absent:
 * none); the refined outputs as of the view (simulator switch Task D: the race model reads them).
 */
function qualifyingOutputs(pace: WeekendPace | null = weekendPace()): Map<CalculatorId, unknown> {
  const tyreModel = Object.fromEntries(
    Array.from({ length: CARS }, (_, k) => {
      const fresh = FRESH[k]!;
      return [carId(k), plainModelCar({ lives: { soft: 14, medium: 22, hard: 32 }, freshSets: fresh === 'hidden' ? unknown('realism') : fresh })];
    }),
  );
  const degradation: DegradationOutput = { stints: {}, standIn: unknown('notApplicable') };
  const out = new Map<CalculatorId, unknown>([
    ...refinedOutputs(),
    [DRIVER_NOISE, plainNoise(CARS, [PLAYER, TEAMMATE])],
    [RACE_INTERACTION, plainInteraction()],
    [TYRE_MODEL, tyreModel],
    [RIVAL_STOPS, rivalStops()],
    [DEGRADATION, degradation],
  ]);
  if (pace !== null) out.set(WEEKEND_PACE, pace);
  return out;
}

/** The planning round's compounds: ours free; car 5 fitted on mediums; every other rival unknown (drawn). */
const planningCompound = (car: CarId): Known<NoiseCompound> | 'free' =>
  car === PLAYER || car === TEAMMATE ? 'free' : car === 5 ? known<NoiseCompound>('medium', 0) : unknown('notApplicable');

/** The race assumptions of these tests (C62d): the entered laps, the qualifying's sets carried over (SP4.3e Task 3). */
const CARRIED: RaceAssumptions = { laps: LAPS, raceLength: 'unknown', sets: 'carried', conditions: IMPORTED };

/** The grid start of the qualifying view (`view`, `outputs`, `race` as given); throws when unknown. */
function gridStart(view: AsOfView = qualifyingView(), outputs: Map<CalculatorId, unknown> = qualifyingOutputs(), race: RaceAssumptions = CARRIED): StartingPoint {
  const sp = buildGridStart(view, outputs, { laps: race.laps, grid: GRID, fittedCompound: planningCompound, race });
  if (!sp.known) throw new Error(`the grid start is unknown (${sp.reason})`);
  return sp.value;
}

const OPTS = { lapClasses: LAP_CLASSES_CONFIG.defaults, rate: PER_LAP_RATE_CONFIG.defaults };
const sum = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0);

describe('the grid start (SP4.3d2 Task 7)', () => {
  it('3: grid start: the grid order, every car at gap 0, fuel = laps × burn, tyre age 0, our cars freeCompound 1, rival odds sum to 1 and hold no compound without a set', () => {
    const view = qualifyingView();
    const sp = gridStart(view);
    expect(sp.lapsTotal).toBe(LAPS);
    expect(sp.lap).toBe(1);
    expect(sp.cars).toBe(CARS);
    expect(Array.from(sp.order)).toEqual(GRID);
    // ported in the simulator switch (Task D; R92, review A9): every car at gap 0 in grid order, the slot acts only
    // through lap 1's start term (the config's gap per place is gone)
    GRID.forEach((k, i) => expect(sp.gapMs[k], `car ${k}, place ${i + 1}`).toBe(0));
    // nothing retired, every car on a fresh set
    for (let k = 0; k < CARS; k++) {
      expect(sp.retired[k], `car ${k}: retired`).toBe(0);
      expect(sp.tyreAge[k], `car ${k}: tyre age`).toBe(0);
      expect(sp.wearPct[k], `car ${k}: wear`).toBe(0);
    }
    // fuel: the entered laps at the shared burn (its measured burn, `planBurnKgPerLap`, C43)
    const laps = view.history.laps as readonly LapRecord[];
    for (let k = 0; k < CARS; k++) {
      const measured = burnPerLapKg(laps.filter((l) => l.carId === k), OPTS);
      expect(measured.known, `car ${k}: a measured burn`).toBe(true);
      if (measured.known) expect(sp.fuelBurnKgPerLap[k], `car ${k}: burn`).toBeCloseTo(measured.value, 9);
      expect(sp.fuelKg[k], `car ${k}: fuel`).toBeCloseTo(LAPS * sp.fuelBurnKgPerLap[k]!, 6);
    }
    // the start: our cars free, the rest not
    expect(sp.start).not.toBeNull();
    const start = sp.start!;
    expect(Array.from(start.freeCompound)).toEqual([1, 1, 0, 0, 0, 0]);
    // our cars draw nothing; the fitted rival keeps its compound and draws nothing
    expect(start.odds[PLAYER]).toBeNull();
    expect(start.odds[TEAMMATE]).toBeNull();
    expect(start.odds[5]).toBeNull();
    expect(NOISE_COMPOUNDS[sp.compound[5]!]).toBe('medium');
    // the unknown rivals: odds summing to 1, each a dry compound with its byStartCompound window, none without a fresh set
    for (const k of [2, 3, 4]) {
      const options = start.odds[k];
      expect(options, `car ${k}: odds`).not.toBeNull();
      expect(options!.length, `car ${k}: options`).toBeGreaterThan(0);
      expect(sum(options!.map((o) => o.p)), `car ${k}: odds sum`).toBeCloseTo(1, 9);
      const fresh = FRESH[k]!;
      for (const o of options!) {
        expect(o.p, `car ${k} ${o.compound}`).toBeGreaterThanOrEqual(0);
        expect(DRY, `car ${k}: ${o.compound} is a dry compound`).toContain(o.compound);
        if (fresh !== 'hidden') expect(fresh[o.compound] ?? 0, `car ${k}: ${o.compound} has a fresh set`).toBeGreaterThan(0);
        const w = byStartCompound(k)[o.compound]!;
        expect({ stopLow: o.stopLow, stopMid: o.stopMid, stopHigh: o.stopHigh }, `car ${k} ${o.compound}: its window`).toEqual({ stopLow: w.lowLap, stopMid: w.midLap, stopHigh: w.highLap });
      }
    }
    expect(start.odds[2]!.map((o) => o.compound)).not.toContain('hard');
    expect(start.odds[4]!.map((o) => o.compound)).not.toContain('soft');
    // hidden sets: every compound of the config's odds (a hidden rival is not restricted)
    expect(start.odds[3]!.length).toBeGreaterThanOrEqual(start.odds[2]!.length);
    // no NaN anywhere (C3)
    for (const [name, values] of arraysOf(sp)) for (let i = 0; i < values.length; i++) expect(Number.isNaN(values[i]), `${name}[${i}]`).toBe(false);
  });

  it('4: the race\'s grid: a race view before the leader\'s lap 2 gives a known starting point with the fitted compounds and freeCompound all 0', () => {
    // a generated race whose even cars start on softs, the odd ones on mediums
    const params = { ...PARAMS, field: PARAMS.field.map((car, i) => ({ ...car, startCompound: (i % 2 === 0 ? 'soft' : 'medium') as NoiseCompound })) };
    const g = generated(params, 7);
    const lap1 = g.race.framesOfLap(1);
    for (const frame of [lap1[0]!, lap1[Math.floor(lap1.length / 2)]!]) {
      const view = materialised(asOfNow(g.viewAt(frame)));
      const pace: WeekendPace = Object.fromEntries(Array.from({ length: params.cars }, (_, k) => [carId(k), known({ paceMs: 90_000 + 100 * k, sdMs: 300, source: 'qualifying' as const, laps: 3 }, 0)]));
      const outputs = new Map([...upstreamOf(view, plainNoise(params.cars, [6, 7], view.at)), [WEEKEND_PACE, pace]]);
      const sp = buildStartingPoint(view, outputs);
      expect(sp.known, `frame ${frame}: ${sp.known ? '' : sp.reason}`).toBe(true);
      if (!sp.known) continue;
      expect(sp.value.lapsTotal, `frame ${frame}`).toBe(params.laps);
      expect(sp.value.start, `frame ${frame}: a grid start`).not.toBeNull();
      expect(Array.from(sp.value.start!.freeCompound), `frame ${frame}`).toEqual(Array.from({ length: params.cars }, () => 0));
      expect([...sp.value.order].sort((a, b) => a - b), `frame ${frame}: every car once`).toEqual(Array.from({ length: params.cars }, (_, k) => k));
      for (let k = 0; k < params.cars; k++) {
        expect(NOISE_COMPOUNDS[sp.value.compound[k]!], `frame ${frame}, car ${k}: its fitted compound`).toBe(k % 2 === 0 ? 'soft' : 'medium');
        // a fitted compound is known: nothing drawn
        expect(sp.value.start!.odds[k] ?? null, `frame ${frame}, car ${k}: no odds`).toBeNull();
      }
    }
  });

  it('5: laps: a 0-stop plan in the Monte Carlo plays exactly `laps` laps from the grid start', () => {
    const sp = gridStart();
    const run = createRun(sp, ZERO_HAZARD(LAPS), RIVAL_RULES, { [TEAMMATE]: { startCompound: 'medium', stops: [] } }, createRng(5));
    const noStop = { startCompound: 'hard' as const, stops: [] };
    // ported in the group {C, D, T} fix round: the race runs on the race model (simulator switch), so the race time is
    // bounded by the same scenario played on the starting point's point model, not by `weekend-pace`'s pace, which the
    // simulator no longer reads (the model's lap is its declared default on this track)
    const pointRaces: number[] = [];
    for (let id = 0; id < 5; id++) {
      const policies = policiesIn(run, id, PLAYER, noStop);
      const { scenario } = scenarioOf(run, id);
      const r = forecast(run, policies, scenario, { trace: true });
      expect(r.trace!.map((t) => t.lap), `scenario ${id}`).toEqual(Array.from({ length: LAPS }, (_, i) => i + 1));
      // our car's race time is its `laps` lap times
      const laps = r.trace!.map((t) => t.lapTimeMs[PLAYER]!);
      // every lap played until the car finishes (lapped) or retires; none after (C3: 0 only past its race)
      const end = laps.findIndex((ms) => ms === 0);
      const played = laps.slice(0, end === -1 ? laps.length : end);
      expect(played.every((ms) => ms > 0), `scenario ${id}: laps played`).toBe(true);
      if (end !== -1) expect(laps.slice(end).every((ms) => ms === 0), `scenario ${id}: nothing after its end`).toBe(true);
      // a retired car (plainNoise's retire rate) has no race time; it must have stopped playing laps
      if (r.raceTimeMs[PLAYER] === 0) {
        expect(end, `scenario ${id}: retired`).not.toBe(-1);
        continue;
      }
      // the race time is the sum of its laps (each rounded to the ms)
      expect(Math.abs(r.raceTimeMs[PLAYER]! - played.reduce((s, ms) => s + ms, 0)), `scenario ${id}: the sum of its laps`).toBeLessThanOrEqual(LAPS);
      // the same scenario (its weather, the same policies, its drawn model) played plain: the drawn race lies near it
      // (ported at the group merge: the base level here has no observation, so a drawn model may lie ±30 % from the
      // point model by its declared spread; the race's noise is what this bound checks)
      const point = forecast(run, policies, { ...scenario, plain: true }).raceTimeMs[PLAYER]!;
      pointRaces.push(point);
      expect(r.raceTimeMs[PLAYER], `scenario ${id}`).toBeGreaterThan(0.9 * point);
      expect(r.raceTimeMs[PLAYER], `scenario ${id}`).toBeLessThan(1.2 * point);
    }
    // the Monte Carlo scores the 0-stop plan from the grid start
    const result = scoreAll(mcInput(sp, { [PLAYER]: [noStop] }), createRng(3), 40);
    const row = carOf(result, PLAYER).rows[0]!;
    expect(Number.isFinite(row.meanMs)).toBe(true);
    expect(row.meanMs).toBeGreaterThan(0.9 * Math.min(...pointRaces));
    expect(row.meanMs).toBeLessThan(1.2 * Math.max(...pointRaces));
  });

  it("6b: pace: the grid start's paceMs and paceSdMs per car are weekend-pace's", () => {
    const sp = gridStart();
    for (let k = 0; k < CARS; k++) {
      expect(sp.paceMs[k], `car ${k}: pace`).toBeCloseTo(PACE[k]!.paceMs, 6);
      expect(sp.paceSdMs[k], `car ${k}: sd`).toBeCloseTo(PACE[k]!.sdMs, 6);
    }
  });

  it("6b: pace: weekend-pace's declared stand-in is read like any pace (SP4.3e Task 6); a car without weekend-pace's pace and without degradation's stand-in makes the grid start unknown('insufficientData'), never 0 (C3)", () => {
    const pace = weekendPace();
    pace[carId(3)] = known({ paceMs: 91_234, sdMs: 900, source: 'standIn', laps: 0 }, 0);
    const standIn = gridStart(qualifyingView(), qualifyingOutputs(pace));
    expect(standIn.paceMs[3], 'car 3: the stand-in pace').toBeCloseTo(91_234, 6);
    expect(standIn.paceSdMs[3], 'car 3: the stand-in sd').toBeCloseTo(900, 6);
    // without qualifying evidence in the field weekend-pace has no stand-in (G5): still insufficientData
    const missing = buildGridStart(qualifyingView(), qualifyingOutputs(weekendPace([3])), { laps: LAPS, grid: GRID, fittedCompound: planningCompound, race: CARRIED });
    expect(missing).toEqual(unknown('insufficientData'));
    const none = buildGridStart(qualifyingView(), qualifyingOutputs(null), { laps: LAPS, grid: GRID, fittedCompound: planningCompound, race: CARRIED });
    expect(none).toEqual(unknown('insufficientData'));
  });

  describe('6b: pace in the race after the grid (call 9)', () => {
    const g = generated();
    /** The car whose race laps are not green: every lap it completed behind the safety car. */
    const SLOW = 3;
    /** The leader's lap 4: every other car has completed a lap after lap 1. */
    const frame = g.race.framesOfLap(4)[0]!;
    const base = materialised(asOfNow(g.viewAt(frame)));
    const laps = (base.history.laps as readonly LapRecord[]).map((l): LapRecord => (l.carId === SLOW ? { ...l, scShare: 1 } : l));
    const view: AsOfView = { ...base, history: { ...base.history, laps } as Projection };
    const upstream = upstreamOf(view, plainNoise(PARAMS.cars, [6, 7], view.at));
    const racePace = (without: readonly number[] = []): WeekendPace =>
      Object.fromEntries(Array.from({ length: PARAMS.cars }, (_, k) => [carId(k), without.includes(k) ? unknown('insufficientData') : known({ paceMs: 93_000 + 37 * k, sdMs: 280 + k, source: 'longRun' as const, laps: 12 }, 0)]));
    const build = (pace: WeekendPace | undefined): StartingPoint => {
      const outputs = new Map(upstream);
      if (pace !== undefined) outputs.set(WEEKEND_PACE, pace);
      const sp = buildStartingPoint(view, outputs);
      if (!sp.known) throw new Error(`unknown (${sp.reason})`);
      return sp.value;
    };

    it('precondition: the leader is past lap 2, and every car but the slow one has a green race lap', () => {
      const sp = build(undefined);
      expect(sp.lap).toBeGreaterThanOrEqual(3);
      expect(sp.start).toBeNull();
      for (let k = 0; k < PARAMS.cars; k++) {
        const own = laps.filter((l) => l.carId === k);
        if (k === SLOW) expect(own.every((l) => l.scShare > 0), 'the slow car: no green lap').toBe(true);
        else expect(own.some((l) => l.lapNumber >= 2 && l.scShare === 0 && l.vscShare === 0), `car ${k}: a green lap`).toBe(true);
      }
    });

    it("a car whose race laps are not yet green keeps weekend-pace's pace after the leader's lap 2; the others race on their own laps", () => {
      const without = build(undefined);
      const withPace = build(racePace());
      expect(withPace.paceMs[SLOW]).toBeCloseTo(93_000 + 37 * SLOW, 6);
      expect(withPace.paceSdMs[SLOW]).toBeCloseTo(280 + SLOW, 6);
      for (let k = 0; k < PARAMS.cars; k++) {
        if (k === SLOW) continue;
        expect(withPace.paceMs[k], `car ${k}: its own laps`).toBeCloseTo(without.paceMs[k]!, 6);
        expect(withPace.paceSdMs[k], `car ${k}`).toBeCloseTo(without.paceSdMs[k]!, 6);
      }
    });

    it("without weekend-pace's pace for the car the stand-in rule as today: the build equals one without weekend-pace", () => {
      const without = build(undefined);
      const unknownForSlow = build(racePace([SLOW]));
      expect(Array.from(unknownForSlow.paceMs)).toEqual(Array.from(without.paceMs));
      expect(Array.from(unknownForSlow.paceSdMs)).toEqual(Array.from(without.paceSdMs));
    });
  });

  it('6: weather: the race forecast (nextForecast) with rain at +30 min → the laps after ~30 min carry it, by the grid leader\'s pace', () => {
    const sp = gridStart();
    expect(sp.weather.known).toBe(true);
    if (!sp.weather.known) return;
    const byLap = sp.weather.value.byLap;
    expect(byLap.map((l) => l.lap)).toEqual(Array.from({ length: LAPS }, (_, i) => i + 1));
    expect(sp.weather.value.accuracy).toBe('perfect');
    // the leader's lap L ends at L × 1.5 minutes: laps 1 … 9 lie before 15 minutes, laps 22 on after 30
    for (const l of byLap) {
      if (l.lap <= 9) expect(l.rainPct, `lap ${l.lap}`).toBe(0);
      if (l.lap >= 22) expect(l.rainPct, `lap ${l.lap}`).toBe(80);
    }
    for (let i = 1; i < byLap.length; i++) expect(byLap[i]!.rainPct, `lap ${byLap[i]!.lap}`).toBeGreaterThanOrEqual(byLap[i - 1]!.rainPct);
    // never this session's own forecast (rain everywhere)
    expect(byLap.some((l) => l.rainPct < 100)).toBe(true);
  });

  it("6: weather: without the race forecast's samples unknown('notReceived'); the grid start stays known", () => {
    expect(gridStart(qualifyingView({ nextForecast: [] })).weather).toEqual(unknown('notReceived'));
    expect(gridStart(qualifyingView({ weatherNow: null })).weather).toEqual(unknown('notReceived'));
  });
});

// The grid slots (simulator switch Task D; R82, R92; reviews A9, B6; C43): each car's slot in the build context and in
// its model is `gridSlotsOf`'s, every car at gap 0 in grid order.
describe('the grid start: gap 0 in grid order, slots by gridSlotsOf (R92, B6)', () => {
  it("planning: every car at gap 0 in the grid order; each car's slot its place in the grid the builder is given, from 1", () => {
    const sp = gridStart();
    expect(sp.context, 'the build context').toBeDefined();
    expect(sp.model, 'the point model').toBeDefined();
    GRID.forEach((k, i) => {
      expect(sp.gapMs[k], `car ${k}: gap`).toBe(0);
      expect(sp.context!.slots[k], `car ${k}: slot`).toBe(i + 1);
      expect(sp.model!.cars[k]?.slot, `car ${k}: its model's slot`).toBe(i + 1);
    });
  });

  /** A generated race's view on the leader's lap 1, with `history` changed as given. */
  const g = generated();
  const lap1View = (change: (h: Projection) => Projection = (h) => h): AsOfView => {
    const base = materialised(asOfNow(g.viewAt(g.race.framesOfLap(1)[0]!)));
    return { ...base, history: change(base.history) };
  };
  const buildOn = (view: AsOfView): StartingPoint => {
    // before any race lap the grid start's old pace field reads weekend-pace (kept until Task Y)
    const sp = buildStartingPoint(view, new Map([...upstreamOf(view, plainNoise(PARAMS.cars, [6, 7], view.at)), [WEEKEND_PACE, plainWeekendPace(PARAMS.cars)]]));
    if (!sp.known) throw new Error(`the race's grid start is unknown (${sp.reason})`);
    return sp.value;
  };

  it("the race before lights out (no grid fact): every car at gap 0, each car's slot its place in the race's order on the grid", () => {
    const view = lap1View();
    expect(view.history.grid, 'no grid fact yet').toHaveLength(0);
    const sp = buildOn(view);
    const running = Array.from(sp.order).filter((k) => sp.retired[k] === 0);
    running.forEach((k, i) => {
      expect(sp.gapMs[k], `car ${k}: gap`).toBe(0);
      expect(sp.context!.slots[k], `car ${k}: slot`).toBe(i + 1);
      expect(sp.model!.cars[k]?.slot, `car ${k}: its model's slot`).toBe(i + 1);
    });
  });

  it('the race after lights out: the grid facts; a car in the pit lane at its fact a pit-lane starter (null)', () => {
    const frame = g.race.framesOfLap(1)[0]!;
    // the grid in reverse slot order; the last car starts from the pit lane
    const facts: GridRecord[] = Array.from({ length: PARAMS.cars }, (_, k) => ({ carId: carId(k), slot: PARAMS.cars - k, at: 0, frame }));
    const starter = PARAMS.cars - 1;
    const pitLane = { machine: 'car-location', id: 0, carId: carId(starter), kind: 'pitLane', start: 0, end: 1, confirmed: true, detail: null, startFrame: frame - 1, endFrame: frame + 1 } as Span;
    const view = lap1View((h) => ({ ...h, grid: facts, spans: { ...h.spans, 'car-location': [...(h.spans['car-location'] ?? []), pitLane] } }) as Projection);
    const sp = buildOn(view);
    for (let k = 0; k < PARAMS.cars; k++) {
      const slot = k === starter ? null : PARAMS.cars - k;
      expect(sp.context!.slots[k], `car ${k}: slot`).toBe(slot);
      expect(sp.model!.cars[k]?.slot, `car ${k}: its model's slot`).toBe(slot);
      if (sp.retired[k] === 0) expect(sp.gapMs[k], `car ${k}: gap`).toBe(0);
    }
  });
});

// The race's sets on the grid start (SP4.3e Task 3, spec §4.4 item 3; report F3a; C8, C43, C47, C50). How these tests
// read the builder (the test agent's decisions):
// - the qualifying's sets are the view's `fixed.setsNow` (the live TyreSets of the as-of view's end); the race is a grand
//   prix's (`recommendedSession` 15, the race's session type);
// - `race.sets: 'carried'`: a car's race sets are those `available` now plus those with `recommendedSession` 15; a set
//   enters with its wear, so the new ones (`wearPct` 0) are exactly the new sets among them;
// - `race.sets: 'fresh'`: per our car the config's `freshRaceSets` counts, every set new; the qualifying's sets unread.
describe('the race sets on the grid start (SP4.3e Task 3)', () => {
  const RACE_SESSION = 15;
  /** The config's fresh race allocation, one scalar entry per compound. */
  const FRESH_KEYS = [
    ['soft', 'freshRaceSetsSoft'],
    ['medium', 'freshRaceSetsMedium'],
    ['hard', 'freshRaceSetsHard'],
    ['inter', 'freshRaceSetsInter'],
    ['wet', 'freshRaceSetsWet'],
  ] as const;
  const tyreSet = (visualCompound: 'soft' | 'medium' | 'hard' | 'inter' | 'wet', o: { wearPct?: number; available?: boolean; fitted?: boolean; recommendedSession?: number }): TyreSet => ({
    actualCompound: visualCompound === 'soft' ? 'C3' : visualCompound === 'medium' ? 'C2' : visualCompound === 'hard' ? 'C1' : visualCompound === 'inter' ? 'inter' : 'wet',
    visualCompound,
    wearPct: o.wearPct ?? 0,
    available: o.available ?? true,
    fitted: o.fitted ?? false,
    recommendedSession: o.recommendedSession ?? 0,
    lifeSpanLaps: 20,
    usableLifeLaps: 18,
    lapDeltaMs: 0,
  });
  /**
   * Our cars' qualifying sets: M used, S used (fitted), both available; H and M2 reserved for the race (`recommendedSession`
   * 15, `available` 0 in qualifying, as the 2026-11-17 recordings show them).
   */
  const QUALIFYING_SETS: TyreSet[] = [
    tyreSet('medium', { wearPct: 22, recommendedSession: 5 }),
    tyreSet('soft', { wearPct: 18, fitted: true, recommendedSession: 5 }),
    tyreSet('hard', { available: false, recommendedSession: RACE_SESSION }),
    tyreSet('medium', { available: false, recommendedSession: RACE_SESSION }),
  ];
  /**
   * The game's rain sets every TyreSets packet holds besides the slicks: an inter and a wet, neither available nor
   * reserved for the race (the race may not use them: they stay out of `tyre-model`'s `raceSets` below).
   */
  const RAIN_SETS: TyreSet[] = [tyreSet('inter', { available: false }), tyreSet('wet', { available: false })];
  /**
   * The qualifying view with our cars' sets `QUALIFYING_SETS` plus `RAIN_SETS` (fitted: the soft), every rival's hidden
   * (realism); its run snapshot's start association from those sets, so it names the inter's and wet's tyre roles (C62c;
   * fixture, simulator switch GX round 2, ruling Q1 a).
   */
  const withSets = (): AsOfView => {
    const view = qualifyingView();
    const ours = { sets: [...QUALIFYING_SETS, ...RAIN_SETS], fittedIdx: 1 };
    const setsNow = Array.from({ length: CARS }, (_, k) => (k === PLAYER || k === TEAMMATE ? known(ours, view.at) : unknown('realism')));
    return withProfilesOf({ ...view, fixed: { ...view.fixed, setsNow } }, qualifyingField(ours));
  };
  /** `tyre-model`'s output with our cars' `raceSets` as Task 3b builds them from `QUALIFYING_SETS`: the available sets and the race-reserved ones (C43: availability is tyre-model's). */
  const withRaceSets = (outputs: Map<CalculatorId, unknown> = qualifyingOutputs()): Map<CalculatorId, unknown> => {
    const model = { ...(outputs.get(TYRE_MODEL) as Record<number, object>) };
    const raceSets = known(QUALIFYING_SETS.map((x) => ({ compound: x.visualCompound as NoiseCompound, wearPct: x.wearPct })), 0);
    for (const k of [PLAYER, TEAMMATE]) model[k] = { ...model[k], raceSets };
    return new Map([...outputs, [TYRE_MODEL, model]]);
  };
  const newOf = (sets: readonly { compound: NoiseCompound; wearPct: number }[]): NoiseCompound[] => sets.filter((s) => s.wearPct <= 0).map((s) => s.compound).sort();
  const countsOf = (sets: readonly { compound: NoiseCompound; wearPct: number }[]): Partial<Record<NoiseCompound, number>> => {
    const out: Partial<Record<NoiseCompound, number>> = {};
    for (const s of sets) out[s.compound] = (out[s.compound] ?? 0) + 1;
    return out;
  };

  it("carried: the qualifying's used M and S and the race's H and M2 (recommendedSession 15, available 0) → start.sets holds H and M2 new", () => {
    const sp = gridStart(withSets(), withRaceSets(), { laps: LAPS, raceLength: 'unknown', sets: 'carried', conditions: IMPORTED });
    for (const car of [PLAYER, TEAMMATE].map(carId)) {
      const sets = sp.sets[car];
      expect(sets, `car ${car}: its race sets`).toBeDefined();
      expect(newOf(sets!), `car ${car}: the new sets are the race's reserved H and M2`).toEqual(['hard', 'medium']);
      // every set it holds is one of the qualifying's available or race-reserved sets, with its wear
      for (const s of sets!) expect(QUALIFYING_SETS.some((q) => q.visualCompound === s.compound && q.wearPct === s.wearPct), `car ${car}: ${JSON.stringify(s)}`).toBe(true);
    }
    // rivals: our cars only
    expect(Object.keys(sp.sets).map(Number).sort()).toEqual([PLAYER, TEAMMATE]);
  });

  // which sets are the race's is tyre-model's judgement (`raceSets`, Task 3b; its rows in test/tyre-model/race-sets.test.ts):
  // the builder reads it, never the sets themselves (C43)
  it('carried: a set neither available now nor reserved for the race is not a race set', () => {
    const view = withSets();
    const extra = [...QUALIFYING_SETS, tyreSet('soft', { available: false, recommendedSession: 6 })];
    const setsNow = view.fixed.setsNow!.map((s, k) => (k === PLAYER ? known({ sets: extra, fittedIdx: 1 }, view.at) : s));
    const sp = gridStart({ ...view, fixed: { ...view.fixed, setsNow } }, withRaceSets(), { laps: LAPS, raceLength: 'unknown', sets: 'carried', conditions: IMPORTED });
    expect(newOf(sp.sets[carId(PLAYER)]!), 'no new soft: the Q3 set is not the race\'s').toEqual(['hard', 'medium']);
  });

  it("fresh: start.sets is the config's freshRaceSets per our car, S×3, M×2, H×1 (plus I×4, W×3), all new", () => {
    // a config entry is a scalar (`ConfigValue`): one entry per compound, as `rivalStartOdds*`
    const defaults = FORECAST_FIELD_CONFIG.defaults as Record<string, unknown>;
    const fresh = Object.fromEntries(FRESH_KEYS.map(([c, key]) => [c, defaults[key]]));
    expect(fresh, 'the config declares freshRaceSets* (C47)').toEqual({ soft: 3, medium: 2, hard: 1, inter: 4, wet: 3 });
    const sp = gridStart(withSets(), qualifyingOutputs(), { laps: LAPS, raceLength: 'unknown', sets: 'fresh', conditions: IMPORTED });
    for (const car of [PLAYER, TEAMMATE].map(carId)) {
      const sets = sp.sets[car];
      expect(sets, `car ${car}: its race sets`).toBeDefined();
      expect(countsOf(sets!), `car ${car}: the fresh allocation`).toEqual({ soft: 3, medium: 2, hard: 1, inter: 4, wet: 3 });
      for (const s of sets!) expect(s.wearPct, `car ${car}: ${s.compound} new`).toBe(0);
    }
    expect(Object.keys(sp.sets).map(Number).sort()).toEqual([PLAYER, TEAMMATE]);
  });

  it('fresh: the counts come from the config (an override of freshRaceSets* is read through view.config)', () => {
    const view = withSets();
    const config: AsOfView['config'] = { ...view.config, 'forecast-field': { freshRaceSetsSoft: 2, freshRaceSetsMedium: 2, freshRaceSetsHard: 2, freshRaceSetsInter: 1, freshRaceSetsWet: 1 } };
    const sp = gridStart({ ...view, config }, qualifyingOutputs(), { laps: LAPS, raceLength: 'unknown', sets: 'fresh', conditions: IMPORTED });
    expect(countsOf(sp.sets[carId(PLAYER)]!)).toEqual({ soft: 2, medium: 2, hard: 2, inter: 1, wet: 1 });
  });
});
