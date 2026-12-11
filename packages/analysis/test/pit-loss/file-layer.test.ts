// R85's file layer in `pit-loss`'s estimators (run5 revision §3; user, decision 2 a; glossary "parent"; C62a, C62b, C86):
// a filed track's lane loss (and in-lap share) is pulled toward its file value corrected by the track population's
// learned `<key>.fileCorrection` (a factor; for the share an added log-odds) ± `<key>.fileTauBetween`; a track whose file
// lacks the value is pulled toward the population's value ± `<key>.tauBetween`, as today. The estimator learns the
// correction from the filed tracks' data; a filed track without data is exactly its corrected file value ± its spread.
//
// The file value reaches `estimate` as the track's declared default (its `prior`, as the snapshot resolved it from the
// track file). Planted races only (`support.ts`); the planted correction and file values are this file's own.
import { LEARN_HYPER_DEFAULTS, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { EstimatorCtx, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { createRng } from '../../../engine/src/util/rng.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { fileLayerOf } from '../../src/pit-loss/file-layer.ts';
import { estimatorOf, gauss, IN_LAP_SHARE, LANE_LOSS, laneKey, laneNoiseValues, merged, populationValues, raceSlice, SHARE_KEY, SHARE_NOISE_KEY, type PlantedStop } from './support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const POP: ProfileId = 'track:population';
const KEY = laneKey('green');
const CORRECTION = `${KEY}.fileCorrection`;
const FILE_TAU = `${KEY}.fileTauBetween`;
const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];
const num = (v: ProfileValue | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('no known value');
  return v.value.value;
};

/** Four filed tracks: their file values and the planted correction (the game's lane loss = file × 1.2). */
const FILED: readonly { track: ProfileId; file: number }[] = [
  { track: 'track:3', file: 14_000 },
  { track: 'track:4', file: 16_000 },
  { track: 'track:5', file: 18_000 },
  { track: 'track:6', file: 20_000 },
];
const PLANTED_CORRECTION = 1.2;

/** Four races per track, six routine green stops each at the track's lane loss (± 300 ms per stop, ± 150 ms per race). */
const races = (tracks: readonly { track: ProfileId; lane: number }[], seed: number) => {
  const rng = createRng(seed);
  return tracks.flatMap(({ track, lane }) =>
    [0, 1, 2, 3].map((k) => {
      const theta = lane + 150 * gauss(rng);
      const stops = Array.from({ length: 6 }, (_, i): PlantedStop => ({ car: 4 + i, lap: 3 + i, laneMs: theta + 300 * gauss(rng) }));
      return raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, round: `${track}-r${k}`, track, stops });
    }),
  );
};

/** The values the estimate reads (the population's catalogue values, every track's lane noise) and its prior (plus the tracks' file values). */
const READ: ProfileValues = merged({ [POP]: populationValues(LANE_LOSS('green'), { value: 17_000, spread: 3000 }) }, laneNoiseValues(300));
/** A value the track file states, as the snapshot resolves it: its source names the file (R85: only a file's value takes the file layer, ruling Q4 a). */
const filedValue = (value: number, total: number): ProfileValue => pv(value, total, total, { source: { kind: 'declared', from: 'track file', file: 'track' } });
/** A declared value no file states (an entry's `otherwise`, R94): known, its source naming no file. */
const otherwiseValue = (value: number, total: number): ProfileValue => pv(value, total, total, { source: { kind: 'declared', from: 'research: otherwise' } });

/** A track's declared value: its file's (a number), none (`null`), or a known value no file states (`{ otherwise }`). */
type Declared = number | null | { otherwise: number };
const priorWith = (files: readonly { track: ProfileId; file: Declared }[]): ReadValue => {
  const values = merged(
    READ,
    Object.fromEntries(files.flatMap(({ track, file }) => (file === null ? [] : [[track, { [KEY]: typeof file === 'number' ? filedValue(file, 1000) : otherwiseValue(file.otherwise, 1000) }]]))),
  );
  return lookup(values);
};

const estimate = (sessions: ReturnType<typeof races>, files: readonly { track: ProfileId; file: Declared }[], extra: readonly ReturnType<typeof raceSlice>[] = []) => {
  const e = estimatorOf(LANE_LOSS('green'));
  const stat = [...sessions, ...extra].reduce((acc, s) => e.combine(acc, e.measure(s, CTX)), e.empty);
  return e.estimate(stat, priorWith(files), lookup(READ), CTX);
};

/** A race on `track` with only a stop-go: the estimate names the track and holds no data of it. */
const noData = (track: ProfileId) => raceSlice({ uid: `nodata-${track}`, track, stops: [{ car: 4, lap: 5, laneMs: 20_000, penaltyServed: true }] });

describe('the file layer in pit-loss.lane-loss-green (R85)', () => {
  const planted = races(
    FILED.map((t) => ({ track: t.track, lane: PLANTED_CORRECTION * t.file })),
    8501,
  );

  it('the track population learns the file correction from the filed tracks (planted 1.2× comes back)', () => {
    const out = estimate(planted, FILED);
    const c = out[POP]?.[CORRECTION];
    expect(c, 'the population holds its fileCorrection').toBeDefined();
    expect(Math.abs(num(c) - PLANTED_CORRECTION)).toBeLessThan(0.05);
    expect(out[POP]?.[FILE_TAU], 'and its fileTauBetween').toBeDefined();
  });

  it('a filed track without data: its file value × the learned correction ± √(fileTauBetween² + (file · correction.total)²), noData', () => {
    const out = estimate(planted, [...FILED, { track: 'track:7', file: 22_000 }], [noData('track:7')]);
    const c = out[POP]?.[CORRECTION] as ProfileValue;
    const fb = num(out[POP]?.[FILE_TAU]);
    const v = out['track:7']?.[KEY];
    expect(num(v)).toBeCloseTo(22_000 * num(c), 3);
    expect(v?.total).toBeCloseTo(Math.hypot(fb, 22_000 * c.total), 3);
    expect(v?.source.kind === 'learned' && v.source.noData).toBe(true);
  });

  it("a track whose file lacks the value: the population's value ± √(tauBetween² + its total²); it never moves the correction", () => {
    const unfiled: ProfileId = 'track:8';
    const withIt = estimate(planted, [...FILED, { track: unfiled, file: null }], races([{ track: unfiled, lane: 30_000 }], 8502));
    const without = estimate(planted, FILED);
    expect(num(withIt[POP]?.[CORRECTION])).toBeCloseTo(num(without[POP]?.[CORRECTION]), 6);
    const noFile = estimate(planted, [...FILED, { track: 'track:9', file: null }], [noData('track:9')]);
    const pop = noFile[POP]?.[KEY] as ProfileValue;
    const tb = num(noFile[POP]?.[`${KEY}.tauBetween`]);
    const v = noFile['track:9']?.[KEY];
    expect(num(v)).toBeCloseTo(num(pop), 3);
    expect(v?.total).toBeCloseTo(Math.hypot(tb, pop.total), 3);
  });

  it("a track whose declared value no file states (an entry's otherwise, R94): no filed track, the population's path; it never moves the correction (ruling Q4 a)", () => {
    const layer = fileLayerOf(KEY, ['track:3', 'track:8'], () => new Map(), priorWith([{ track: 'track:3', file: 14_000 }, { track: 'track:8', file: { otherwise: 25_000 } }]), CTX);
    expect(layer.filed('track:3')).toEqual({ file: 14_000 });
    expect(layer.filed('track:8')).toBeUndefined();
    // in the estimate: as a track whose file lacks the value
    const unfiled: ProfileId = 'track:8';
    const withIt = estimate(planted, [...FILED, { track: unfiled, file: { otherwise: 25_000 } }], races([{ track: unfiled, lane: 30_000 }], 8502));
    const without = estimate(planted, FILED);
    expect(num(withIt[POP]?.[CORRECTION])).toBeCloseTo(num(without[POP]?.[CORRECTION]), 6);
    const asOtherwise = estimate(planted, [...FILED, { track: 'track:9', file: { otherwise: 25_000 } }], [noData('track:9')]);
    const asNone = estimate(planted, [...FILED, { track: 'track:9', file: null }], [noData('track:9')]);
    const v = asOtherwise['track:9']?.[KEY];
    expect(num(v)).toBeCloseTo(num(asNone['track:9']?.[KEY]), 6);
    expect(v?.total).toBeCloseTo(asNone['track:9']?.[KEY]?.total ?? NaN, 6);
  });

  it("from neutral: the file values kept, the correction started at 1 ± 0.375, the planted 1.2× is still found", () => {
    const neutral = merged(READ, { [POP]: { [CORRECTION]: pv(1, 0.375) } });
    const e = estimatorOf(LANE_LOSS('green'));
    const stat = planted.reduce((acc, s) => e.combine(acc, e.measure(s, CTX)), e.empty);
    const files = merged(neutral, Object.fromEntries(FILED.map((t) => [t.track, { [KEY]: filedValue(t.file, 1000) }])));
    const out = e.estimate(stat, lookup(files), lookup(neutral), CTX);
    expect(Math.abs(num(out[POP]?.[CORRECTION]) - PLANTED_CORRECTION)).toBeLessThan(0.05);
  });
});

describe('the file layer in pit-loss.in-lap-share: an added log-odds (R85)', () => {
  const logit = (p: number): number => Math.log(p / (1 - p));
  const expit = (x: number): number => 1 / (1 + Math.exp(-x));
  const FILES = [0.2, 0.35, 0.5, 0.65];
  const PLANTED_LOG_ODDS = 0.5;
  const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];

  it('the share\'s fileCorrection comes back as the planted log-odds shift', () => {
    const rng = createRng(8503);
    const e = estimatorOf(IN_LAP_SHARE);
    const sessions = TRACKS.flatMap((track, t) =>
      [0, 1, 2, 3].map((k) => {
        const theta = expit(logit(FILES[t] as number) + PLANTED_LOG_ODDS);
        const stops = Array.from({ length: 6 }, (_, i): PlantedStop => ({ car: 4 + i, lap: 3 + i, laneMs: 17_000, share: theta + 0.02 * gauss(rng) }));
        return raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, round: `${track}-r${k}`, track, stops });
      }),
    );
    const stat = sessions.reduce((acc, s) => e.combine(acc, e.measure(s, CTX)), e.empty);
    const read = merged(
      { [POP]: { ...populationValues(IN_LAP_SHARE, { value: 0.4, spread: 0.2 }), ...populationValues(LANE_LOSS('green'), { value: 17_000, spread: 3000 }) } },
      Object.fromEntries(TRACKS.map((track) => [track, { [KEY]: pv(17_000, 300), [SHARE_NOISE_KEY]: pv(0.02, 0.002) }])),
    );
    const prior = merged(read, Object.fromEntries(TRACKS.map((track, t) => [track, { [SHARE_KEY]: filedValue(FILES[t] as number, 0.25) }])));
    const out = e.estimate(stat, lookup(prior), lookup(read), CTX);
    const c = out[POP]?.[`${SHARE_KEY}.fileCorrection`];
    expect(c, 'the population holds the share\'s fileCorrection').toBeDefined();
    expect(Math.abs(num(c) - PLANTED_LOG_ODDS)).toBeLessThan(0.15);
  });
});
