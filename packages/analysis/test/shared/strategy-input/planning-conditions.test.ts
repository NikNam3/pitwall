// The planning input on the round's conditions (SP4.3f Task 2, spec §4.1, §4.3; C3, C43, C50, C62d): the round's as-of
// view (`asOfEnded(view, { laps, nextForecast })`) takes the entered conditions in place of the qualifying's
// `nextForecast`, and every planning reader follows them through it: `planningInputFrom`'s `planning.rainPct` (the
// highest rain chance of the given samples; unknown without any, never 0 %, C3, review focus 3) and the race's start
// weather (`buildGridStart`, the one builder, C50: the given samples mapped onto laps by the grid leader's pace).
//
// The qualifying is a builder race's view after its last frame seen as an ended one-shot qualifying (as
// `strategy/planning-support.ts`' `qualifyingAsOf`): the race-only sub-machines' spans removed, the qualifying's
// weekend-phase and session-phase (`finished`) spans added, every open span closed by `finish` on the frame after the
// last (so `asOfEnded`'s situation at the end is the projection's, C26), its own race samples `[{0, clear, 1}]`.
//
// Ported in the simulator switch (Task D; R92; reviews A5, B19, N8; C62c, C62d): the ended qualifying carries the empty
// run snapshot of its field (`withDeclaredProfiles`: every key its declared default, the start association from its
// slots and the player's sets), as the planning replay hands the job a run snapshot. New: planning reads the next
// session's values everywhere (`'next'`: the point values, the draw's inputs, A5), its hazard on the profiles
// (`raceHazardFromProfiles`), and offers every compound of our cars' sets at the qualifying's end (B19).
import { IMPORTED, NOISE_COMPOUNDS, unknown, type ForecastSample, type Known, type NoiseCompound, type OpenSpan, type Span, type StartingPoint, type Weather } from '@pitwall/domain';
import { asOfEnded, type AsOfView, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceHazardFromProfiles } from '../../../src/race-hazard/from-profiles.ts';
import { chainedInput } from '../../../src/shared/chained-draw/index.ts';
import { MODEL_ESTIMATORS, pointValuesOf, rolesOf } from '../../../src/shared/model-values/index.ts';
import { planningInputFrom } from '../../../src/shared/strategy-input/index.ts';
import type { StrategyInput } from '../../../src/shared/strategy-input/input.ts';
import { openSpan } from '../../situated.ts';
import { NO_PLANS } from '../../strategy/planning-support.ts';
import { once, OURS, RACE, SETS, viewAtFrame } from '../../strategy/support.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { movedRefined, refinedOutputsOf } from './model-support.ts';

/** The race's laps as entered in the round. */
const LAPS = 56;

/** The sub-machines that run only in the race (C17): none of them has a span in a qualifying session. */
const RACE_ONLY = new Set(['session-phase-race', 'race-control-race', 'car-activity-race', 'compound-rule', 'penalties']);

/** A forecast sample `offsetMs` after the session start (integer ms, C4). */
const sample = (offsetMs: number, weather: Weather, rainPct: number): ForecastSample => ({
  offsetMs,
  weather,
  trackTempC: 30,
  trackTempTrend: 'flat',
  airTempC: 22,
  airTempTrend: 'flat',
  rainPct,
});

/** The qualifying's own race samples (its last Session packet's `nextForecast`): clear, 1 %. */
const QUALIFYING_NEXT: ForecastSample[] = [sample(0, 'clear', 1)];
/** The round's conditions as entered: light rain at the start (60 %), heavy rain from +30 min (80 %). */
const ENTERED: ForecastSample[] = [sample(0, 'lightRain', 60), sample(1_800_000, 'heavyRain', 80)];

/** The ended qualifying session's view (see the header). */
const ENDED = once((): EngineView => {
  const race = RACE();
  const view = viewAtFrame(race, race.lastFrame);
  const endFrame = race.lastFrame + 1;
  const end = view.live.sessionTime;
  const close = (s: OpenSpan): Span => ({ ...s, end, endFrame }) as Span;
  const spans: Record<string, Span[]> = {};
  for (const [machine, list] of Object.entries(view.history.spans)) if (!RACE_ONLY.has(machine) && machine !== 'weekend-phase') spans[machine] = [...(list as Span[])];
  for (const [machine, open] of Object.entries(view.situation.byMachine)) {
    if (RACE_ONLY.has(machine) || machine === 'weekend-phase') continue;
    spans[machine] = [...(spans[machine] ?? []), ...(open as OpenSpan[]).map(close)];
  }
  spans['weekend-phase'] = [close(openSpan('weekend-phase', 'qualifying', { detail: { format: 'oneShot', segment: undefined } }))];
  spans['session-phase-qualifying'] = [close(openSpan('session-phase-qualifying', 'finished'))];
  const session = { ...view.live.session, weather: 'clear' as const, forecast: [sample(0, 'clear', 0), sample(900_000, 'clear', 0)], forecastAccuracy: 'perfect' as const, nextForecast: QUALIFYING_NEXT };
  return withDeclaredProfiles({
    ...view,
    live: { ...view.live, session } as EngineView['live'],
    situation: { weekendPhase: { kind: 'qualifying', format: 'oneShot', segment: undefined }, byMachine: {} } as EngineView['situation'],
    history: { ...view.history, spans },
  });
});

/** The planning input on `asOf` for the entered laps, the qualifying's sets carried, no prepared plans. */
const inputOn = (asOf: AsOfView): StrategyInput => planningInputFrom(asOf, { laps: LAPS, race: { laps: LAPS, raceLength: 'unknown', sets: 'carried', conditions: IMPORTED }, prepared: NO_PLANS(OURS) });

describe("the planning input on the round's conditions (SP4.3f Task 2)", () => {
  it('planning-conditions: planning.rainPct is the given samples\' highest rain chance, known(80), not the qualifying\'s 1', () => {
    const input = inputOn(asOfEnded(ENDED(), { laps: LAPS, nextForecast: ENTERED }));
    expect(input.planning?.rainPct).toMatchObject({ known: true, value: 80 });
  });

  it("planning-conditions: nextForecast [] → planning.rainPct unknown('notReceived'), never 0 % (C3, review focus 3)", () => {
    const input = inputOn(asOfEnded(ENDED(), { laps: LAPS, nextForecast: [] }));
    expect(input.planning?.rainPct).toEqual(unknown('notReceived'));
  });

  it("planning-conditions: start.weather follows the given samples: the first lap's rain chance is the first sample's 60, not the qualifying's 1", () => {
    const input = inputOn(asOfEnded(ENDED(), { laps: LAPS, nextForecast: ENTERED }));
    expect(input.start.known, input.start.known ? '' : input.start.reason).toBe(true);
    if (!input.start.known) return;
    const weather = input.start.value.weather;
    expect(weather.known, weather.known ? '' : weather.reason).toBe(true);
    if (!weather.known) return;
    expect(weather.value.byLap.map((l) => l.lap)).toEqual(Array.from({ length: LAPS }, (_, i) => i + 1));
    // the first lap's middle lies a lap's half (the leader's pace, about 100 s) past +0, so between 60 % and 80 % close to 60
    const first = weather.value.byLap[0]!.rainPct;
    expect(first).toBeGreaterThanOrEqual(60);
    expect(first).toBeLessThan(61);
    // later laps rise towards the +30 min sample's 80 %, never past it
    for (const l of weather.value.byLap) expect(l.rainPct, `lap ${l.lap}`).toBeLessThanOrEqual(80);
    expect(weather.value.byLap.at(-1)!.rainPct).toBeGreaterThan(first);
  });

  it("planning-conditions: without given conditions the qualifying's own samples stay (rainPct known(1))", () => {
    const input = inputOn(asOfEnded(ENDED(), { laps: LAPS }));
    expect(input.planning?.rainPct).toMatchObject({ known: true, value: 1 });
  });
});

/** A known value, or the test fails with its reason. */
function valueOf<T>(k: Known<T>, what: string): T {
  if (!k.known) throw new Error(`${what}: unknown (${k.reason})`);
  return k.value;
}

// Planning on the race model (simulator switch Task D; reviews A5, B19).
describe("the planning input's race model (simulator switch Task D)", () => {
  /** The round's as-of view with the refined outputs as of it, each next value moved by 1 % (the live ones as they are). */
  const planted = once((): AsOfView => {
    const asOf = asOfEnded(ENDED(), { laps: LAPS, nextForecast: ENTERED });
    return { ...asOf, outputs: movedRefined(refinedOutputsOf(asOf), 'next', 1.01) };
  });
  const startOn = (asOf: AsOfView): StartingPoint => valueOf(inputOn(asOf).start, 'the grid start');

  it("planning's point values are the refined next values (A5): the planted next values reach the points and the draw's inputs, the live ones do not", () => {
    const asOf = planted();
    const sp = startOn(asOf);
    const roles = valueOf(rolesOf(asOf), 'the roles');
    expect(sp.roles, 'the roles (C62c)').toEqual(roles);
    expect(sp.points, 'the next values').toEqual(valueOf(pointValuesOf(asOf, roles, 'next'), 'the next points'));
    expect(sp.points, 'not the live ones').not.toEqual(valueOf(pointValuesOf(asOf, roles, 'live'), 'the live points'));
    expect(sp.profileDraws, "the draw's inputs for the next session").toEqual(valueOf(chainedInput(asOf, MODEL_ESTIMATORS, 'next'), 'the chained input'));
  });

  it("planning's hazard is the profiles' (raceHazardFromProfiles) on the round's view, for the next session (R92)", () => {
    const asOf = planted();
    expect(inputOn(asOf).hazard).toEqual(raceHazardFromProfiles(asOf, 'next'));
  });

  it("planning offers every compound of our cars' sets at the qualifying's end (B19): each has its tyre role and our cars' model of it", () => {
    const sp = startOn(asOfEnded(ENDED(), { laps: LAPS, nextForecast: ENTERED }));
    const isNoise = (c: string): c is NoiseCompound => (NOISE_COMPOUNDS as readonly string[]).includes(c);
    const compounds = [...new Set(SETS.map((s) => s.visualCompound as string))].filter(isNoise);
    expect(compounds.length, 'the sets hold more than one compound').toBeGreaterThan(1);
    for (const c of compounds) {
      expect(sp.roles?.tyres[c], `${c}: its tyre role`).toBeTruthy();
      for (const car of OURS) expect(sp.model?.cars[car]?.lap[c], `car ${car} ${c}: its lap values`).toBeTruthy();
    }
  });
});
