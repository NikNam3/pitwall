// The score job's case frames and the run inputs in force (simulator switch S1; user B1 a; reviews N3, N4; supervisor
// ruling Q1 b; contract C3, C39, C51, C62, C62a, C62c, C76):
//  - the round outputs (`ROUND_AS_OF`) are computed once per run, however many case frames it rebuilds;
//  - a case frame reads the view's run snapshot, association and basis (the ones in force now): a case whose predict
//    frame lies before a later `basisChosen`, `snapshotChosen` or `association` decision in the projection is left out
//    (its inputs are not in the view, C3) and counted in the report's `casesBeforeDecision`; a case after it is scored
//    on the view's basis, as a run without the decision scores it.
// Generator races with the declared run snapshot (`withDeclaredProfiles`); behaviour, no number of today's output.
import { carId, type DecisionRecord, type ForecastScoreReport, type FrameNumber, type ScoreCase } from '@pitwall/domain';
import { createRng, type AsOfUnit } from '@pitwall/engine/readers';
import { describe, expect, it, vi } from 'vitest';
import { naturalExperiments } from '../../src/forecast-score/experiments.ts';
import { forecastCases, type Horizon } from '../../src/forecast-score/forecasts.ts';
import { caseFrames, run, type ScoreInput } from '../../src/forecast-score/job.ts';
import { REFINED_AS_OF, ROUND_AS_OF } from '../../src/shared/refine/as-of.ts';
import { CONFIG, generated, inputAt, viewOf } from './support.ts';

/** Computed once, on first use (a throw fails the test that asked, not the file). */
const once = <T>(f: () => T): (() => T) => {
  let v: { value: T } | undefined;
  return () => (v ??= { value: f() }).value;
};

const race = generated();

/** The horizons scored here; no CRPS (its first lap past the race), so each run stays short. */
const HORIZONS: Horizon[] = [1, 3];
const cheap = (input: ScoreInput): ScoreInput => ({
  ...input,
  config: { ...input.config, 'forecast-score': { ...input.config['forecast-score'], horizons: HORIZONS.join(','), crpsFirstLap: 1_000 } },
});

const inputOnce = once(() => cheap(inputAt(race)));
const baseOnce = once(() => run(inputOnce(), createRng(0)));

/** A frame in the middle of lap 12 of the leader: on no leader crossing, so no case is predicted on it. */
const DECISION_FRAME: FrameNumber = (() => {
  const frames = race.framesOfLap(12);
  return frames[Math.floor(frames.length / 2)] as FrameNumber;
})();

/** `input` with `decision` appended to the projection's decisions, on the frame it describes. */
const withDecision = (input: ScoreInput, decision: DecisionRecord): ScoreInput => {
  const h = input.history;
  return {
    ...input,
    history: {
      ...h,
      decisions: [...h.decisions, decision],
      appendedAt: { ...h.appendedAt, decisions: [...(h.appendedAt?.['decisions'] ?? []), decision.frame] },
    } as ScoreInput['history'],
  };
};

const basisChosen = (frame: FrameNumber): DecisionRecord => ({ kind: 'basisChosen', basis: { practice: [{ sessionUid: 'fp1', weekendId: '1' }], qualifying: null }, frame });
const snapshotChosen = (frame: FrameNumber): DecisionRecord => ({ kind: 'snapshotChosen', snapshot: 'another-snapshot', frame });
const association = (frame: FrameNumber): DecisionRecord => ({ kind: 'association', role: { kind: 'humanDriver', car: carId(6) }, profile: 'driver:person:alex', frame });

/** Every table of a report by name, with its cases. */
const tablesOf = (report: ForecastScoreReport): Map<string, readonly ScoreCase[]> =>
  new Map([
    ...(['rejoin', 'undercut', 'scStop'] as const).map((k) => [`experiments.${k}`, report.experiments[k].cases] as const),
    ...report.forecasts.flatMap((f) => (['lapTime', 'position', 'baselinePosition'] as const).map((k) => [`h${f.horizon}.${f.basis}.${k}`, f[k].cases] as const)),
  ]);

/** Whether a scored case of a table was predicted before `frame`: its experiment's or forecast's predict frame. */
const predictedBefore = (input: ScoreInput, frame: FrameNumber) => {
  const experiments = naturalExperiments(input.history, CONFIG);
  const forecasts = forecastCases(input.history, HORIZONS, CONFIG.minPredictLap);
  return (table: string, c: ScoreCase): boolean => {
    const kind = table.startsWith('experiments.') ? (table.slice('experiments.'.length) as keyof typeof experiments) : undefined;
    const of: readonly { carId: number; lap: number; predictFrame: FrameNumber }[] = kind === undefined ? forecasts : experiments[kind];
    const matching = of.filter((k) => k.carId === c.carId && k.lap === c.lap);
    expect(matching.length, `${table} car ${c.carId} lap ${c.lap}: its case`).toBeGreaterThan(0);
    return matching.every((k) => k.predictFrame < frame);
  };
};

/** The cases (each once: an experiment's, a forecast's by car, lap, horizon and basis) of `report` predicted before `frame`. */
const casesBefore = (input: ScoreInput, report: ForecastScoreReport, frame: FrameNumber): number => {
  const before = predictedBefore(input, frame);
  const keys = new Set<string>();
  for (const [table, cases] of tablesOf(report)) {
    const key = table.startsWith('experiments.') ? table : table.split('.').slice(0, 2).join('.');
    for (const c of cases) if (before(table, c)) keys.add(`${key}:${c.carId}:${c.lap}`);
  }
  return keys.size;
};

/** `report`'s tables with only the cases predicted at or after `frame`. */
const casesFrom = (input: ScoreInput, report: ForecastScoreReport, frame: FrameNumber): Map<string, ScoreCase[]> => {
  const before = predictedBefore(input, frame);
  return new Map([...tablesOf(report)].map(([table, cases]) => [table, cases.filter((c) => !before(table, c))]));
};

describe('the score job computes the round outputs once per run (N4)', () => {
  it('each ROUND_AS_OF form runs once, however many case frames the run rebuilds', () => {
    const rounds = REFINED_AS_OF.filter((u) => ROUND_AS_OF.includes(u.id));
    expect(rounds.length).toBeGreaterThan(0);
    const spies = rounds.map((u) => vi.spyOn(u as AsOfUnit, 'asOf'));
    try {
      const report = run(inputOnce(), createRng(0));
      const predictLaps = new Set(report.forecasts.flatMap((f) => f.position.cases.map((c) => c.lap)));
      expect(predictLaps.size, 'the run rebuilds several case frames').toBeGreaterThan(1);
      rounds.forEach((u, i) => expect(spies[i], u.id).toHaveBeenCalledTimes(1));
    } finally {
      for (const s of spies) s.mockRestore();
    }
  }, 120_000);
});

describe('a case frame reads the run inputs in force now (ruling Q1 b)', () => {
  const decidedOnce = once(() => {
    const input = withDecision(inputOnce(), basisChosen(DECISION_FRAME));
    return { input, report: run(input, createRng(0)) };
  });

  it('a case before a later basis-chosen decision is left out and counted', () => {
    const base = baseOnce();
    const { input, report } = decidedOnce();
    expect(base.casesBeforeDecision ?? 0, 'without a decision none is left out').toBe(0);
    const before = predictedBefore(input, DECISION_FRAME);
    for (const [table, cases] of tablesOf(report)) for (const c of cases) expect(before(table, c), `${table} car ${c.carId} lap ${c.lap}`).toBe(false);
    const leftOut = casesBefore(input, base, DECISION_FRAME);
    expect(leftOut, 'the race has cases before the decision').toBeGreaterThan(0);
    expect(report.casesBeforeDecision ?? 0).toBeGreaterThanOrEqual(leftOut);
  }, 120_000);

  it("a case after it is scored on the view's basis: as a run without the decision scores it", () => {
    const base = baseOnce();
    const { input, report } = decidedOnce();
    const after = casesFrom(input, base, DECISION_FRAME);
    expect([...after.values()].some((cases) => cases.length > 0), 'the race has cases after the decision').toBe(true);
    for (const [table, cases] of tablesOf(report)) expect(cases, table).toEqual(after.get(table));
    // the case frame's as-of view holds the view's run snapshot and basis
    const view = viewOf(race);
    const lap = forecastCases(input.history, HORIZONS, CONFIG.minPredictLap).find((c) => c.predictFrame > DECISION_FRAME);
    expect(lap, 'a forecast case after the decision').toBeDefined();
    const at = caseFrames(input).at(lap!.predictFrame, lap!.predictAt).view;
    expect(at.basis).toEqual(view.basis);
    expect(at.profiles).toEqual(view.profiles);
  }, 120_000);

  it.each([
    ['snapshot-chosen', snapshotChosen],
    ['association', association],
  ] as const)('a case before a later %s decision is left out and counted the same way', (_, decision) => {
    const base = baseOnce();
    const input = withDecision(inputOnce(), decision(DECISION_FRAME));
    const report = run(input, createRng(0));
    const after = casesFrom(input, base, DECISION_FRAME);
    for (const [table, cases] of tablesOf(report)) expect(cases, table).toEqual(after.get(table));
    expect(report.casesBeforeDecision ?? 0).toBeGreaterThanOrEqual(casesBefore(input, base, DECISION_FRAME));
    expect(report.casesBeforeDecision ?? 0).toBeGreaterThan(0);
  }, 120_000);

  it('a decision before every case, or one that names no run input (a plan cleared), leaves every case in', () => {
    const base = baseOnce();
    const early = run(withDecision(inputOnce(), basisChosen(1 as FrameNumber)), createRng(0));
    expect(early.casesBeforeDecision ?? 0).toBe(0);
    for (const [table, cases] of tablesOf(early)) expect(cases, table).toEqual(tablesOf(base).get(table));
    const plan = run(withDecision(inputOnce(), { kind: 'planCleared', carId: carId(3), frame: DECISION_FRAME }), createRng(0));
    expect(plan.casesBeforeDecision ?? 0).toBe(0);
    for (const [table, cases] of tablesOf(plan)) expect(cases, table).toEqual(tablesOf(base).get(table));
  }, 120_000);
});
