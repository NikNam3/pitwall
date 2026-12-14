// The score's forecasts read the profiles (simulator switch S2; review B15; design §16; contract C39, C41, C47, C51):
// the job's input drops the old `priors` and `drivers` from the forecast's path (it carries the run snapshot only), so
// the profiles `pitwall score --profiles`, `--defaults` or `--leave-out-learn` hand the run change the scores: planted
// driver-pace values (each AI driver's `driver-pace.offset`) change the lap-time scores, and the same planted values
// twice give the same report. A generator race with the declared run snapshot (`withDeclaredProfiles`) and planted
// values over it; behaviour, no number of today's output.
import { known, type EntryKey, type ForecastScoreReport, type ProfileId, type ProfileValue } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { FORECAST_SCORE_JOB } from '../../src/forecast-score/index.ts';
import { prepareScore, run, type ScoreInput } from '../../src/forecast-score/job.ts';
import { generated, inputAt, viewOf } from './support.ts';

/** Computed once, on first use (a throw fails the test that asked, not the file). */
const once = <T>(f: () => T): (() => T) => {
  let v: { value: T } | undefined;
  return () => (v ??= { value: f() }).value;
};

const race = generated();

/** `input` scoring horizons 1 and 3, no CRPS (its first lap past the race), the point forecast only. */
const scoring = (input: ScoreInput): ScoreInput => ({
  ...input,
  config: { ...input.config, 'forecast-score': { ...input.config['forecast-score'], horizons: '1,3', crpsFirstLap: 1_000, predictiveRaces: 0 } },
});

/** Whether a held key is `driver-pace.offset` itself or its copy at a race-length setting (`driver-pace.offset#<rl>`, R68). */
const isOffset = (key: EntryKey): boolean => key === 'driver-pace.offset' || /^driver-pace\.offset#[^.]+$/.test(key);

/**
 * `input` with each AI driver's `driver-pace.offset` (and its per-setting copies) planted: the AI drivers the start
 * association names, in slot order, alternately `+offset` and `−offset` (pctLap, within the entry's range).
 */
function planted(input: ScoreInput, offset: number): { input: ScoreInput; count: number } {
  const profiles = input.profiles;
  if (!profiles.known) throw new Error('planted: the input has no run snapshot');
  const values = structuredClone(profiles.value.values) as Record<ProfileId, Record<EntryKey, ProfileValue>>;
  const ai = profiles.value.association.aiDriver.filter((p): p is ProfileId => p !== null);
  let count = 0;
  ai.forEach((profile, i) => {
    const byKey = values[profile];
    if (byKey === undefined) return;
    for (const key of Object.keys(byKey) as EntryKey[]) {
      if (!isOffset(key)) continue;
      byKey[key] = { ...byKey[key]!, value: known(i % 2 === 0 ? offset : -offset, 0) };
      count++;
    }
  });
  return { input: { ...input, profiles: known({ ...profiles.value, values }, profiles.at) }, count };
}

/** Every forecast lap-time case's predicted lap time, by table, car and lap. */
const lapTimes = (report: ForecastScoreReport): Map<string, number> =>
  new Map(report.forecasts.flatMap((f) => f.lapTime.cases.map((c) => [`${f.lapTime.name}:${c.carId}:${c.lap}`, c.predicted] as const)));

const inputOnce = once(() => scoring(inputAt(race)));
const declaredOnce = once(() => run(inputOnce(), createRng(0)));
const plantedOnce = once(() => {
  const p = planted(inputOnce(), 0.02);
  return { ...p, report: run(p.input, createRng(0)) };
});

describe("the score job's input: the run snapshot, not the old priors and drivers (S2)", () => {
  it('ScoreInput drops priors and drivers from the forecast\'s path; the job declares no drivers read (C41)', () => {
    const input = prepareScore(viewOf(race)) as ScoreInput & Record<string, unknown>;
    expect(input.profiles.known, 'the run snapshot').toBe(true);
    expect('priors' in input, 'no priors').toBe(false);
    expect('drivers' in input, 'no drivers').toBe(false);
    expect(FORECAST_SCORE_JOB.reads).not.toContain('drivers');
  });
});

describe('planted driver-pace values change the scores (B15)', () => {
  it('planted driver-pace values change the lap-time scores', () => {
    const declared = lapTimes(declaredOnce());
    const { count, report } = plantedOnce();
    expect(count, 'the AI drivers hold driver-pace.offset').toBeGreaterThan(0);
    const plantedTimes = lapTimes(report);
    expect(declared.size, 'the race has scored lap-time cases').toBeGreaterThan(0);
    expect([...plantedTimes.keys()].sort(), 'the same cases scored').toEqual([...declared.keys()].sort());
    expect([...plantedTimes].some(([k, t]) => t !== declared.get(k)), 'some predicted lap time moves with the planted values').toBe(true);
  }, 240_000);

  it('the same planted values twice give the same report', () => {
    const again = planted(inputOnce(), 0.02);
    expect(run(again.input, createRng(0))).toEqual(plantedOnce().report);
  }, 240_000);
});
