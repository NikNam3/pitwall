// The neutralised field on the race model (simulator switch Task C; R83; math §2.1; run5 revision §2.2; Review focus 3):
// a neutralised lap replaces the formula (`neutralisedLapMs`, the one owner): under SC the queue's leader laps at
// `T · scPaceFactor`, a car behind at `T · scDeltaFactor` until it reaches its slot `scQueueGapMs` behind the car ahead
// (its queue state from the simulated gaps: the gap to the car one position ahead at the lap's start, in the queue once
// it reached its slot on an earlier SC lap), then at the queue's pace; under VSC every car at `T · vscPaceFactor`. No
// imperfection, big event, interaction or start term acts on a neutralised lap. Hand-built models (`start.ts`).
import type { NeutralisedValues, StartingPoint } from '@pitwall/domain';
import { createRng } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { raceForecast } from '../../src/race-forecast/index.ts';
import { neutralisedLapMs } from '../../src/shared/neutralised-lap/index.ts';
import { drawn, interaction, noStops, PACE_MS, plainWith, startingPoint, traceAt, type CarSpec } from './start.ts';

/** The neutralised values of every start here: T 90 s; a car behind closes 27 s a lap on the queue's pace. */
const V: NeutralisedValues = { baseMs: 90_000, scPaceFactor: 1.4, scDeltaFactor: 1.1, scQueueGapMs: 800, vscPaceFactor: 1.3 };
const SC_FROM = 6;
const SC_TO = 12;

const field = (cars: CarSpec[], lapsTotal = 15): StartingPoint =>
  startingPoint({ lap: 5, lapsTotal, cars, neutralised: V, interaction: interaction({ minGapMs: 500 }) });

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('race-forecast: the SC queue (R83, Review focus 3)', () => {
  it('the leader laps at T · scPaceFactor, whatever its own pace', () => {
    const start = field([{ gapMs: 0, paceMs: 91_000 }, { gapMs: 3_000 }]);
    const r = raceForecast(start, noStops(2), plainWith([{ kind: 'sc', fromLap: SC_FROM, toLap: SC_TO }]), createRng(1), { trace: true });
    for (const lap of range(SC_FROM, SC_TO)) expect(Math.abs(traceAt(r, lap).lapTimeMs[0]! - V.baseMs * V.scPaceFactor), `lap ${lap}`).toBeLessThanOrEqual(1);
  });

  it('a field spread over a whole lap: each car closes at the delta pace over several laps and the queue forms in order', () => {
    // A leads; B 30 s, C 60 s and D 85 s behind it (D on the lap before), all at T: the SC from lap 6 to 12
    const gaps = [0, 30_000, 60_000, 85_000];
    const start = field(gaps.map((gapMs) => ({ gapMs })));
    const r = raceForecast(start, noStops(4), plainWith([{ kind: 'sc', fromLap: SC_FROM, toLap: SC_TO }]), createRng(1), { trace: true });

    // the expected lines: each SC lap of each car by the one owner, its queue state from the gaps at the lap's start
    const line = gaps.map((g) => g);
    const queued = gaps.map(() => false);
    const expected = new Map<number, number[]>();
    for (const lap of range(SC_FROM, SC_TO)) {
      const before = line.slice();
      for (let k = 0; k < gaps.length; k++) {
        const gapAheadMs = k === 0 ? null : before[k]! - before[k - 1]!;
        line[k] = before[k]! + neutralisedLapMs(V, 'sc', { gapAheadMs, inQueue: queued[k]! });
      }
      for (let k = 1; k < gaps.length; k++) if (line[k]! - line[k - 1]! <= V.scQueueGapMs + 1e-6) queued[k] = true;
      expected.set(lap, line.map((t) => t - line[0]!));
    }

    for (const lap of range(SC_FROM, SC_TO)) {
      const t = traceAt(r, lap);
      expect(Array.from(t.position), `lap ${lap}: the order holds`).toEqual([1, 2, 3, 4]);
      for (let k = 1; k < gaps.length; k++) expect(Math.abs(t.gapMs[k]! - expected.get(lap)![k]!), `lap ${lap}, car ${k}`).toBeLessThanOrEqual(2);
    }
    // the last car closes on more than one lap, then sits in its slot
    const toAhead = (lap: number): number => traceAt(r, lap).gapMs[3]! - traceAt(r, lap).gapMs[2]!;
    const closing = range(SC_FROM, SC_TO).filter((lap) => toAhead(lap) < (lap === SC_FROM ? 25_000 : toAhead(lap - 1)) - 1);
    expect(closing.length, 'laps D closes on').toBeGreaterThanOrEqual(2);
    for (let k = 1; k < gaps.length; k++) expect(Math.abs(traceAt(r, SC_TO).gapMs[k]! - traceAt(r, SC_TO).gapMs[k - 1]! - V.scQueueGapMs), `car ${k} in its slot`).toBeLessThanOrEqual(2);
  });

  it('a car a lap behind on the road laps at T · scDeltaFactor while it closes', () => {
    const start = field([{ gapMs: 0 }, { gapMs: 85_000 }]);
    const r = raceForecast(start, noStops(2), plainWith([{ kind: 'sc', fromLap: SC_FROM, toLap: SC_TO }]), createRng(1), { trace: true });
    // 85 s to close at 27 s a lap: three whole laps at the delta pace
    for (const lap of [SC_FROM, SC_FROM + 1, SC_FROM + 2]) expect(Math.abs(traceAt(r, lap).lapTimeMs[1]! - V.baseMs * V.scDeltaFactor), `lap ${lap}`).toBeLessThanOrEqual(1);
  });
});

describe('race-forecast: the VSC (R83)', () => {
  it('VSC: every car laps at T · vscPaceFactor, whatever its pace, and keeps its gap', () => {
    const start = field([
      { gapMs: 0, paceMs: 91_000 },
      { gapMs: 3_000, paceMs: 89_500 },
      { gapMs: 7_000, paceMs: 90_700 },
    ]);
    const r = raceForecast(start, noStops(3), plainWith([{ kind: 'vsc', fromLap: SC_FROM, toLap: 8 }]), createRng(1), { trace: true });
    for (const lap of range(SC_FROM, 8)) for (const car of [0, 1, 2]) expect(Math.abs(traceAt(r, lap).lapTimeMs[car]! - V.baseMs * V.vscPaceFactor), `lap ${lap}, car ${car}`).toBeLessThanOrEqual(1);
  });
});

describe('race-forecast: nothing but the neutralised lap acts on one (math §2.1)', () => {
  it('no imperfection and no big event on a neutralised lap (drawn scenarios)', () => {
    const noisy: CarSpec = { imperfection: { scale: 1_000, shape: 1, meanMs: 1_000, bigRatePerLap: 0.5, bigSizeMs: 9_000, retireRatePerLap: 0 } };
    const start = field([{ ...noisy, gapMs: 0 }, { ...noisy, gapMs: 30_000 }, { ...noisy, gapMs: 60_000 }]);
    for (const id of range(1, 20)) {
      const vsc = raceForecast(start, noStops(3), drawn(id, [{ kind: 'vsc', fromLap: SC_FROM, toLap: 8 }]), createRng(id), { trace: true });
      for (const lap of range(SC_FROM, 8)) for (const car of [0, 1, 2]) expect(Math.abs(traceAt(vsc, lap).lapTimeMs[car]! - V.baseMs * V.vscPaceFactor), `scenario ${id}, VSC lap ${lap}, car ${car}`).toBeLessThanOrEqual(1);
      const sc = raceForecast(start, noStops(3), drawn(id, [{ kind: 'sc', fromLap: SC_FROM, toLap: 8 }]), createRng(id), { trace: true });
      for (const lap of range(SC_FROM, 8)) expect(Math.abs(traceAt(sc, lap).lapTimeMs[0]! - V.baseMs * V.scPaceFactor), `scenario ${id}, SC lap ${lap}`).toBeLessThanOrEqual(1);
    }
  });

  it('green laps of the same cars do scatter (the imperfection acts there)', () => {
    const noisy: CarSpec = { imperfection: { scale: 1_000, shape: 1, meanMs: 1_000, bigRatePerLap: 0, bigSizeMs: 0, retireRatePerLap: 0 } };
    const start = field([{ ...noisy, gapMs: 0 }]);
    const laps = range(1, 20).map((id) => traceAt(raceForecast(start, noStops(1), drawn(id), createRng(id), { trace: true }), SC_FROM).lapTimeMs[0]!);
    expect(new Set(laps).size).toBeGreaterThan(10);
    expect(laps.some((t) => Math.abs(t - PACE_MS) > 1)).toBe(true);
  });
});
