// One stop's laps, one owner (simulator switch Task B; reviews A1, A15, B4, B14; R87; math §2.4; C43): `stopLapsMs` over
// plain values, the caller giving each base lap (the green formula without warm-up and fresh offset, or the neutralised
// or mixed lap under SC or VSC); the stop mixture's mean (`meanStationaryMs`) and one drawn stationary time
// (`drawStationaryMs`); the loss to pit exit (`rejoinLossMs`). Hand-built values (C84).
import type { StopTimeMixture, StopValues } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import type { SetValues } from '../../src/lap-model/from-profiles.ts';
import { lapFormulaMs, type LapState, type LapValues } from '../../src/shared/lap-formula/index.ts';
import { mixedLapMs, neutralisedLapMs, type NeutralisedValues } from '../../src/shared/neutralised-lap/index.ts';
import { drawStationaryMs, meanStationaryMs, rejoinLossMs, stopLapsMs } from '../../src/stop-cost/index.ts';

const MIXTURE: StopTimeMixture = { levelMs: [2400, 2950, 3410], probabilities: [0.15, 0.25, 0.6], jitterMs: 30 };
const MEAN = 0.15 * 2400 + 0.25 * 2950 + 0.6 * 3410;

const STOP: StopValues = { laneMs: 19_200, inLapShare: 0.27, stationary: MIXTURE, releaseGapMs: 2000 };

/** Lap values (by hand): the new set's warm-up and fresh offset are this file's inputs. */
const LAP: LapValues = {
  baseMs: 96_600,
  fieldLevel: 0,
  evolution: -0.00005,
  car: 0.005,
  driver: 0.0037,
  difficulty: -0.0009,
  raceMode: 0.036,
  freshOffset: -0.004,
  lossCurveMs: [135, 270, 405, 540, 675, 900, 1350],
  lossScale: 1.3,
  warmupMs: [700, 250],
  fuelEffectMsPerKg: 20,
};
const NEW_SET: SetValues = { freshOffset: LAP.freshOffset, warmupMs: LAP.warmupMs };
/** The out-lap's state: the new set's first lap. */
const OUT: LapState = { progressLaps: 20, fuelKg: 50, setAgeLaps: 0, wearPct: 0.5, difficulty: 95, race: true };
/** The in-lap's state: the old set's last lap. */
const IN: LapState = { ...OUT, progressLaps: 19, fuelKg: 51.8, setAgeLaps: 18, wearPct: 35 };
/** A lap's green formula without the new set's warm-up and fresh offset (the caller's base: the remainder holds them). */
const bare = (s: LapState): number => lapFormulaMs({ ...LAP, warmupMs: [0, 0], freshOffset: 0 }, s);

const laps = (o: Partial<{ stop: StopValues; baseIn: number; baseOut: number; green: number; set: SetValues; stationary: number; wait: number; f: number }> = {}) =>
  stopLapsMs(o.stop ?? STOP, o.baseIn ?? lapFormulaMs(LAP, IN), o.baseOut ?? bare(OUT), o.green ?? 1, LAP, o.set ?? NEW_SET, o.stationary ?? MEAN, o.wait ?? 0, o.f ?? 0.85);

describe('stopLapsMs: one stop\'s in-lap and out-lap (math §2.4; review A1)', () => {
  it('the in-lap: its base + the lane loss\'s in-lap share; the out-lap: its base + the rest of the lane loss + stationary + wait + the remainder', () => {
    const f = 0.85;
    const r = laps({ wait: 1300, f });
    expect(r.inLapMs).toBeCloseTo(lapFormulaMs(LAP, IN) + 0.27 * 19_200, 6);
    const remainder = LAP.warmupMs[0] + (1 - f) * LAP.baseMs * LAP.freshOffset;
    expect(r.outLapMs).toBeCloseTo(bare(OUT) + 0.73 * 19_200 + MEAN + 1300 + remainder, 6);
  });

  it('the out-lap holds the new set\'s warm-up and fresh offset once: with the stretch ending at the line and no lane loss it is the green formula itself', () => {
    const none: StopValues = { ...STOP, laneMs: 0 };
    const r = laps({ stop: none, stationary: 0, f: 0 });
    expect(r.outLapMs).toBeCloseTo(lapFormulaMs(LAP, OUT), 6);
    // more warm-up moves the out-lap by exactly that much, the in-lap not at all
    const warmer = laps({ stop: none, stationary: 0, f: 0, set: { ...NEW_SET, warmupMs: [1600, 250] } });
    expect(warmer.outLapMs - r.outLapMs).toBeCloseTo(900, 6);
    expect(warmer.inLapMs - r.inLapMs).toBeCloseTo(0, 6);
  });

  it('the new set\'s lap-2 warm-up is on neither lap', () => {
    const a = laps();
    const b = laps({ set: { ...NEW_SET, warmupMs: [700, 900] } });
    expect(b.inLapMs).toBeCloseTo(a.inLapMs, 6);
    expect(b.outLapMs).toBeCloseTo(a.outLapMs, 6);
  });

  it('the stationary time and the wait are the caller\'s (a drawn one, a double stack\'s wait): each adds to the out-lap one for one', () => {
    const a = laps();
    expect(laps({ stationary: MEAN + 500 }).outLapMs - a.outLapMs).toBeCloseTo(500, 6);
    expect(laps({ wait: 2200 }).outLapMs - a.outLapMs).toBeCloseTo(2200, 6);
    expect(laps({ wait: 2200 }).inLapMs).toBeCloseTo(a.inLapMs, 6);
  });
});

describe('stopLapsMs under SC or VSC: the caller\'s neutralised base laps, the remainder on the green share only (review B4)', () => {
  const NV: NeutralisedValues = { baseMs: LAP.baseMs, scPaceFactor: 1.31, scDeltaFactor: 1.12, scQueueGapMs: 900, vscPaceFactor: 1.23 };
  const QUEUE = { gapAheadMs: 4000, inQueue: false } as const;
  const SC_STOP: StopValues = { ...STOP, laneMs: 12_000 };

  it('an SC in-lap\'s base is the neutralised lap: the in-lap is it + the SC lane loss\'s in-lap share', () => {
    const baseIn = neutralisedLapMs(NV, 'sc', QUEUE);
    const r = laps({ stop: SC_STOP, baseIn });
    expect(r.inLapMs).toBeCloseTo(baseIn + 0.27 * 12_000, 6);
  });

  it('a partly neutralised out-lap: its mixed base, the remainder on its green share only', () => {
    const shares = { sc: 0.6, vsc: 0 };
    const green = 1 - shares.sc - shares.vsc;
    const baseOut = mixedLapMs(bare(OUT), shares, NV, QUEUE);
    const f = 0.85;
    const remainder = LAP.warmupMs[0] + (1 - f) * LAP.baseMs * LAP.freshOffset;
    const r = laps({ stop: SC_STOP, baseOut, green, f });
    expect(r.outLapMs).toBeCloseTo(baseOut + 0.73 * 12_000 + MEAN + green * remainder, 6);
    // a whole SC out-lap: no tyre term (R83)
    const whole = laps({ stop: SC_STOP, baseOut: neutralisedLapMs(NV, 'sc', QUEUE), green: 0, f });
    expect(whole.outLapMs).toBeCloseTo(neutralisedLapMs(NV, 'sc', QUEUE) + 0.73 * 12_000 + MEAN, 6);
  });
});

describe('the stop mixture (R87): its mean and one drawn stationary time', () => {
  it('meanStationaryMs = Σ p_i · level_i', () => {
    expect(meanStationaryMs(MIXTURE)).toBeCloseTo(MEAN, 9);
    expect(meanStationaryMs({ levelMs: [2500, 2500, 2500], probabilities: [0, 0, 1], jitterMs: 0 })).toBe(2500);
  });

  it('drawStationaryMs: the level by u on the cumulative probabilities, plus z · jitter', () => {
    // cumulative 0.15, 0.40, 1
    expect(drawStationaryMs(MIXTURE, 0.05, 0)).toBe(2400);
    expect(drawStationaryMs(MIXTURE, 0.3, 0)).toBe(2950);
    expect(drawStationaryMs(MIXTURE, 0.9, 0)).toBe(3410);
    expect(drawStationaryMs(MIXTURE, 0.3, 1.5)).toBeCloseTo(2950 + 1.5 * 30, 9);
    expect(drawStationaryMs(MIXTURE, 0.9, -2)).toBeCloseTo(3410 - 2 * 30, 9);
  });

  it('over u uniform the levels come in their probabilities, and the draws average to the mean', () => {
    const n = 20_000;
    const counts = [0, 0, 0];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const x = drawStationaryMs(MIXTURE, (i + 0.5) / n, 0);
      counts[MIXTURE.levelMs.indexOf(x)]! += 1;
      sum += x;
    }
    counts.forEach((c, i) => expect(c / n, `level ${i + 1}`).toBeCloseTo(MIXTURE.probabilities[i] as number, 3));
    expect(sum / n).toBeCloseTo(MEAN, 0);
  });
});

describe('rejoinLossMs: the loss to pit exit (reviews A15, B14)', () => {
  it('the lane loss + the mixture\'s mean stationary time; no remainder, no wait', () => {
    expect(rejoinLossMs(STOP)).toBeCloseTo(19_200 + MEAN, 9);
    expect(rejoinLossMs({ ...STOP, laneMs: 12_000 })).toBeCloseTo(12_000 + MEAN, 9);
  });

  it('a person\'s and an AI role\'s mixtures differ by their means only', () => {
    const person: StopValues = { ...STOP, stationary: { ...MIXTURE, probabilities: [0.8, 0.15, 0.05] } };
    expect(rejoinLossMs(STOP) - rejoinLossMs(person)).toBeCloseTo(meanStationaryMs(MIXTURE) - meanStationaryMs(person.stationary), 9);
  });
});
