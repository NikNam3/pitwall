// What a case frame's starting point is built on (simulator switch S2; S1 Q2 ruled; contract C8, C26, C39, C43, C51):
//  - its `fixed.setsNow` = the sets each car held as of that frame: its newest current lap's recorded `tyreSets` in the
//    projection cut there (realism-hidden stays `unknown('realism')`), through `setsAsOf` (one owner, C43);
//  - its race model = `raceModelOf` on the refined values as of its frame (`pointValuesOf` of the as-of view, the roles
//    there, the starting point's context), not on the values now.
// A generator race with the declared run snapshot (`withDeclaredProfiles`); behaviour, no number of today's output.
import { currentLaps, unknown, type CarId, type FrameNumber, type LapRecord } from '@pitwall/domain';
import { projectionAsOf } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { forecastCases, type ForecastCase } from '../../src/forecast-score/forecasts.ts';
import { caseFrames, type ScoreInput } from '../../src/forecast-score/job.ts';
import { buildStartingPoint } from '../../src/shared/forecast-field/index.ts';
import { modelValuesOf, pointValuesOf, rolesOf } from '../../src/shared/model-values/index.ts';
import { raceModelOf } from '../../src/shared/race-model/index.ts';
import { CONFIG, generated, inputAt } from './support.ts';

/** Computed once, on first use (a throw fails the test that asked, not the file). */
const once = <T>(f: () => T): (() => T) => {
  let v: { value: T } | undefined;
  return () => (v ??= { value: f() }).value;
};

const race = generated();
const inputOnce = once(() => inputAt(race));

/** The predict frames of the race's forecast cases (h1), in order: the first and the last are far apart. */
const casesOnce = once((): ForecastCase[] => {
  const byFrame = new Map<FrameNumber, ForecastCase>();
  for (const c of forecastCases(inputOnce().history, [1], CONFIG.minPredictLap)) if (!byFrame.has(c.predictFrame)) byFrame.set(c.predictFrame, c);
  return [...byFrame.values()].sort((a, b) => a.predictFrame - b.predictFrame);
});

/** Each car's newest current lap in the projection of `input` cut at `frame` (C26: as the job's as-of view sees it). */
const newestLapsAt = (input: ScoreInput, frame: FrameNumber): Map<CarId, LapRecord> => {
  const cut = projectionAsOf({ history: input.history, situation: input.situation }, frame);
  const newest = new Map<CarId, LapRecord>();
  for (const l of currentLaps(cut.history.laps as readonly LapRecord[])) newest.set(l.carId, l);
  return newest;
};

/** `input` with every lap of car `car` holding its sets hidden (realism, C8). */
const hidingSetsOf = (input: ScoreInput, car: CarId): ScoreInput => ({
  ...input,
  history: { ...input.history, laps: input.history.laps.map((l) => (l.carId === car ? { ...l, tyreSets: unknown('realism') } : l)) } as ScoreInput['history'],
});

describe("a case frame's sets (S1 Q2, ruled at S2)", () => {
  it("a case frame's setsNow = each car's newest current lap's recorded sets as of that frame", () => {
    const input = inputOnce();
    const cases = casesOnce();
    expect(cases.length, 'the race has forecast cases on several frames').toBeGreaterThan(2);
    const frames = caseFrames(input);
    const first = cases[0] as ForecastCase;
    const last = cases.at(-1) as ForecastCase;
    const seen: string[] = [];
    for (const c of [last, first]) {
      const setsNow = frames.at(c.predictFrame, c.predictAt).view.fixed.setsNow;
      expect(setsNow, `frame ${c.predictFrame}: the sets as of it, not none`).not.toBeNull();
      const newest = newestLapsAt(input, c.predictFrame);
      expect([...newest.values()].some((l) => l.tyreSets.known), 'the race records its cars\' sets').toBe(true);
      for (const [car, l] of newest) {
        const sets = setsNow?.[car];
        expect(sets?.known, `frame ${c.predictFrame} car ${car}`).toBe(l.tyreSets.known);
        if (sets?.known !== true || !l.tyreSets.known) continue;
        expect(sets.value.sets, `frame ${c.predictFrame} car ${car}: its newest lap's sets`).toEqual(l.tyreSets.value);
        const fitted = l.tyreSets.value.findIndex((s) => s.fitted);
        if (fitted >= 0) expect(sets.value.fittedIdx, `frame ${c.predictFrame} car ${car}: the fitted set`).toBe(fitted);
      }
      seen.push(JSON.stringify(setsNow));
    }
    expect(seen[0], 'the sets of the last case frame are not those of the first: as of each frame').not.toBe(seen[1]);
  }, 120_000);

  it("a realism-hidden car's sets stay unknown('realism') in every case frame (C8)", () => {
    const hidden = 3 as CarId;
    const input = hidingSetsOf(inputOnce(), hidden);
    const c = casesOnce().at(-1) as ForecastCase;
    const setsNow = caseFrames(input).at(c.predictFrame, c.predictAt).view.fixed.setsNow;
    expect(setsNow?.[hidden]).toEqual(unknown('realism'));
    expect(setsNow?.some((s, car) => car !== hidden && s?.known === true), 'the other cars\' sets are known').toBe(true);
  }, 120_000);
});

describe("a case's race model (S2)", () => {
  it("a case's model = raceModelOf on the refined values as of its frame", () => {
    const input = inputOnce();
    const cases = casesOnce();
    const frames = caseFrames(input);
    const pointsSeen: string[] = [];
    for (const c of [cases[0] as ForecastCase, cases.at(-1) as ForecastCase]) {
      const { view, outputs } = frames.at(c.predictFrame, c.predictAt);
      const start = buildStartingPoint(view, outputs);
      expect(start.known, `frame ${c.predictFrame}: a starting point`).toBe(true);
      if (!start.known) continue;
      const roles = rolesOf(view);
      expect(roles.known).toBe(true);
      if (!roles.known) continue;
      const points = pointValuesOf(view, roles.value, 'live');
      expect(points.known).toBe(true);
      if (!points.known) continue;
      expect(start.value.points, `frame ${c.predictFrame}: the refined values as of it`).toEqual(points.value);
      expect(start.value.roles).toEqual(roles.value);
      const context = start.value.context;
      expect(context).toBeDefined();
      const model = raceModelOf(modelValuesOf(points.value), roles.value, context!);
      expect(model.known).toBe(true);
      if (model.known) expect(start.value.model, `frame ${c.predictFrame}: raceModelOf on them`).toEqual(model.value);
      pointsSeen.push(JSON.stringify(points.value));
    }
    expect(pointsSeen[0], 'the refined values move between the first and the last case frame').not.toBe(pointsSeen[1]);
  }, 120_000);
});
