// A stop on the race model (simulator switch Task C; math §2.4; R41, R87; reviews A1, B4): the in-lap and out-lap
// come from `stopLapsMs` (the one owner) over the lap's base laps (green, or the neutralised lap under SC or VSC); the
// stationary time is drawn from the stopping car's mixture (`drawStationaryMs`: its level by its role's probabilities,
// plus the jitter); a double stack's second car waits `max(0, first car's box exit + its release gap − its arrival)`;
// the lane loss is the condition's (green, VSC, SC); the new set's warm-up is paid once. Lone cars or cars far apart
// (no interaction); hand-built models (`start.ts`).
import type { Policy, StartingPoint, StopTimeMixture } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { drawn, fixedStationary, interaction, noStops, PACE_MS, PLAIN, plainWith, startingPoint, traceAt, withCar } from './start.ts';

const LEVELS: StopTimeMixture['levelMs'] = [2_200, 3_000, 4_500];
const JITTER_MS = 80;
const AI: StopTimeMixture = { levelMs: LEVELS, probabilities: [0.6, 0.3, 0.1], jitterMs: JITTER_MS };
const HUMAN: StopTimeMixture = { levelMs: LEVELS, probabilities: [0.9, 0.08, 0.02], jitterMs: JITTER_MS };
const LOSSES = { green: 22_000, vsc: 13_000, sc: 11_000, inLapShare: 0.4 };

const stopAt = (lap: number): Policy => ({ stops: [{ lap, compound: 'medium' }] });

describe('race-forecast: the stationary time (R87)', () => {
  it("stationary times sit on the three levels ± jitter in the role's proportions (10 000 stops per role, 2 %)", () => {
    // an AI car and a human car 40 s apart, each stopping once onto its own compound; every term but the stop 0
    const start = startingPoint({
      lap: 5,
      lapsTotal: 7,
      cars: [
        { gapMs: 0, stationary: AI },
        { gapMs: 40_000, stationary: HUMAN, human: true },
      ],
      pitLossMs: LOSSES,
    });
    const laneMs = start.model!.cars[0]!.stop.green.laneMs;
    const none = raceForecast(start, noStops(2), drawn(1), createRng(1));
    expect(raceForecast(start, noStops(2), drawn(2), createRng(2)).raceTimeMs).toEqual(none.raceTimeMs);
    const N = 10_000;
    const stationary: [number[], number[]] = [[], []];
    for (let id = 1; id <= N; id++) {
      const r = raceForecast(start, [stopAt(6), stopAt(6)], drawn(id), createRng(id));
      for (const car of [0, 1] as const) stationary[car].push(r.raceTimeMs[car]! - none.raceTimeMs[car]! - laneMs);
    }
    for (const [car, mixture] of [[0, AI], [1, HUMAN]] as const) {
      const level = stationary[car].map((s) => LEVELS.reduce((best, l, i) => (Math.abs(s - l) < Math.abs(s - LEVELS[best]!) ? i : best), 0));
      stationary[car].forEach((s, i) => expect(Math.abs(s - LEVELS[level[i]!]!), `car ${car}: ${s} ms off every level`).toBeLessThanOrEqual(6 * JITTER_MS + 1));
      for (let i = 0; i < 3; i++) {
        const share = level.filter((l) => l === i).length / N;
        expect(Math.abs(share - mixture.probabilities[i]!), `car ${car}, level ${i + 1}`).toBeLessThanOrEqual(0.02);
      }
      const offsets = stationary[car].map((s, i) => s - LEVELS[level[i]!]!);
      const mean = offsets.reduce((a, b) => a + b, 0) / N;
      const sd = Math.sqrt(offsets.reduce((a, b) => a + (b - mean) ** 2, 0) / (N - 1));
      // the rounding of race times to whole ms adds about 0.3 ms of spread
      expect(Math.abs(sd / JITTER_MS - 1), `car ${car}: the jitter`).toBeLessThanOrEqual(0.1);
    }
  });
});

describe('race-forecast: the double stack (R41)', () => {
  it("a double stack adds the release-gap wait: max(0, the first car's box exit + the second car's release gap − its arrival)", () => {
    // our two cars (one box) 600 ms apart, equal pace, no passes; a fixed 2.5 s stationary; the second car's release gap 1 s
    const wait = (entryGapMs: number): { second: number; first: number } => {
      const start = startingPoint({
        lap: 1,
        lapsTotal: 25,
        cars: [
          { gapMs: 0, stationary: fixedStationary(2_500), releaseGapMs: 3_000 },
          { gapMs: entryGapMs, stationary: fixedStationary(2_500), releaseGapMs: 1_000 },
        ],
        ours: [0, 1],
        interaction: interaction({ curve: { cap: 0 } }),
        // no DRS, so the gap the second car arrives with stays its start gap (test-fix round, ruling Q4 a)
        drsZones: [],
      });
      const second = stopAt(10);
      const stacked = raceForecast(start, [stopAt(10), second], PLAIN, createRng(1));
      const apart = raceForecast(start, [stopAt(14), second], PLAIN, createRng(1));
      return { second: stacked.raceTimeMs[1]! - apart.raceTimeMs[1]!, first: stacked.raceTimeMs[0]! - apart.raceTimeMs[0]! };
    };
    const close = wait(600);
    expect(Math.abs(close.second - (2_500 + 1_000 - 600))).toBeLessThanOrEqual(1);
    expect(Math.abs(close.first)).toBeLessThanOrEqual(1);
    // arriving after the first car has left the box and its release gap has passed: no wait
    expect(Math.abs(wait(4_000).second)).toBeLessThanOrEqual(1);
  });
});

describe('race-forecast: the condition of a stop (R87; review B4)', () => {
  /** A lone car stopping at the end of lap 8 under `kind` on laps 8–10, its stop values per condition planted. */
  const cost = (kind: 'green' | 'sc' | 'vsc'): number => {
    let start: StartingPoint = startingPoint({ lap: 5, lapsTotal: 12, cars: [{ gapMs: 0 }], pitLossMs: LOSSES });
    start = withCar(start, 0, (m) => ({
      ...m,
      stop: {
        green: { ...m.stop.green, laneMs: 18_000, stationary: fixedStationary(2_000) },
        vsc: { ...m.stop.vsc, laneMs: 9_000, stationary: fixedStationary(2_000) },
        sc: { ...m.stop.sc, laneMs: 6_000, stationary: fixedStationary(2_000) },
      },
    }));
    const scenario = kind === 'green' ? PLAIN : plainWith([{ kind, fromLap: 8, toLap: 10 }]);
    const withStop = raceForecast(start, [stopAt(8)], scenario, createRng(1));
    const without = raceForecast(start, noStops(1), scenario, createRng(1));
    return withStop.raceTimeMs[0]! - without.raceTimeMs[0]!;
  };

  it("an SC stop uses the SC lane loss, a VSC stop the VSC's, a green stop the green's (the model's, not the track's pit loss)", () => {
    expect(Math.abs(cost('sc') - (6_000 + 2_000))).toBeLessThanOrEqual(1);
    expect(Math.abs(cost('vsc') - (9_000 + 2_000))).toBeLessThanOrEqual(1);
    expect(Math.abs(cost('green') - (18_000 + 2_000))).toBeLessThanOrEqual(1);
  });

  it("an SC stop's in-lap and out-lap are the neutralised laps plus the lane loss's shares (the lone car leads the queue)", () => {
    const start = withCar(startingPoint({ lap: 5, lapsTotal: 12, cars: [{ gapMs: 0 }], pitLossMs: LOSSES, neutralised: { scPaceFactor: 1.4 } }), 0, (m) => ({
      ...m,
      stop: { ...m.stop, sc: { ...m.stop.sc, laneMs: 6_000, inLapShare: 0.4, stationary: fixedStationary(2_000) } },
    }));
    const r = raceForecast(start, [stopAt(8)], plainWith([{ kind: 'sc', fromLap: 8, toLap: 10 }]), createRng(1), { trace: true });
    const scLapMs = PACE_MS * 1.4;
    expect(Math.abs(traceAt(r, 8).lapTimeMs[0]! - (scLapMs + 0.4 * 6_000))).toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 9).lapTimeMs[0]! - (scLapMs + 0.6 * 6_000 + 2_000))).toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 10).lapTimeMs[0]! - scLapMs)).toBeLessThanOrEqual(1);
  });
});

describe('race-forecast: the new set on the out-lap (review A1)', () => {
  it('the out-lap holds the new set\'s lap-1 warm-up once, the next lap its lap-2 warm-up', () => {
    // a lone car on an old medium set; warm-up 1.5 s and 0.6 s; the stop's lane loss split 40/60 at the line
    const start = startingPoint({ lap: 5, lapsTotal: 12, cars: [{ gapMs: 0, tyreAge: 10, stationary: fixedStationary(2_500), lap: { warmupMs: [1_500, 600] } }], pitLossMs: LOSSES });
    const laneMs = start.model!.cars[0]!.stop.green.laneMs;
    const r = raceForecast(start, [stopAt(7)], PLAIN, createRng(1), { trace: true });
    expect(Math.abs(traceAt(r, 6).lapTimeMs[0]! - PACE_MS), 'a lap on the old set').toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 7).lapTimeMs[0]! - (PACE_MS + 0.4 * laneMs)), 'the in-lap').toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 8).lapTimeMs[0]! - (PACE_MS + 0.6 * laneMs + 2_500 + 1_500)), 'the out-lap').toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 9).lapTimeMs[0]! - (PACE_MS + 600)), 'the second lap on the set').toBeLessThanOrEqual(1);
    expect(Math.abs(traceAt(r, 10).lapTimeMs[0]! - PACE_MS), 'the third').toBeLessThanOrEqual(1);
  });
});
