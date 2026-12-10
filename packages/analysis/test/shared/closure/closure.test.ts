// The closure check (race model Plan 2 Task X1; math §2.1, §2.4, §3.2 "Wear within a stint"; R36, R50, R56, R80;
// C3, C25, C26): per window, what happened minus the model's terms (C1's lap formula, C2's stop cost), also against the
// field's same laps. Every test plants values in a simulated race (`support.ts`) and runs the closure with the planted
// values (a perfect model) or with one term wrong; a wrong term shows in the window kinds it acts on and in no other.
import { carId, currentLaps, known, MINI_SECTORS, unknown, type CarId, type EntryKey, type Known, type LapRecord, type StopCost } from '@pitwall/domain';
import type { DeepReadonly, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { RACE_HAZARD_CONFIG } from '../../../src/race-hazard/config.ts';
import { ALL_ENTRIES } from '../../../src/shared/entries/index.ts';
import { closure, closureSummary, windowsOf, type ClosureLapValues, type ClosureRow, type Window, type WindowKind } from '../../../src/shared/closure/index.ts';
import { queueStates } from '../../../src/shared/neutralised-lap/index.ts';
import type { LapValues } from '../../../src/shared/lap-formula/index.ts';
import type { DriverRole } from '../../../src/shared/slices/driven.ts';
import {
  CARS,
  EXIT_BOUNDARY,
  HUMAN_SLOT,
  inLapOf,
  LAPS,
  mixtureStopCostOf,
  raceSlice,
  SC_LAPS,
  stopCostOf,
  T_MS,
  TRUE_STOP,
  trueStop,
  trueValues,
  valuesBy,
  VSC_LAPS,
  wearOf,
} from './support.ts';

const KINDS: readonly WindowKind[] = ['stop', 'stintStart', 'stint', 'neutralised', 'start'];
/** The kinds a perfect model closes: every kind but `neutralised`, whose laps no model term holds (the SC's pace). */
const CLOSED_KINDS: readonly WindowKind[] = ['stop', 'stintStart', 'stint', 'start'];
/**
 * The kinds whose laps have the field's same laps outside every warm-up window (`fieldReference`'s rule, R42): race
 * laps 1–2 are every set's laps 1 and 2, so a start window has no field reference of its own.
 */
const FIELD_KINDS: readonly WindowKind[] = ['stop', 'stintStart', 'stint'];
const NEUTRAL: ReadonlySet<number> = new Set([...SC_LAPS, ...VSC_LAPS]);

const rowsOf = (
  slice: DeepReadonly<SessionSlice>,
  values: (car: CarId, role: DriverRole) => Known<LapValues> = valuesBy(),
  stop: (car: CarId, condition: 'green' | 'vsc' | 'sc') => Known<StopCost> = trueStop,
): ClosureRow[] => closure(slice, values, stop, windowsOf(slice.projection));

const keyOf = (w: Window): string => `${w.kind}/${w.car}/${[...w.laps].sort((a, b) => a - b).join(',')}`;

/** Each row of `wrong` minus its row of `right` (the same window), by kind. */
const diffsByKind = (right: readonly ClosureRow[], wrong: readonly ClosureRow[]): Map<WindowKind, { row: ClosureRow; diff: number }[]> => {
  const base = new Map(right.map((r) => [keyOf(r.window), r]));
  const out = new Map<WindowKind, { row: ClosureRow; diff: number }[]>(KINDS.map((k) => [k, []]));
  expect(wrong.length).toBe(right.length);
  for (const r of wrong) {
    const b = base.get(keyOf(r.window));
    if (b === undefined) throw new Error(`no row of ${keyOf(r.window)} in the right model's rows`);
    out.get(r.window.kind)?.push({ row: r, diff: r.residualMs - b.residualMs });
  }
  return out;
};

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const se = (xs: readonly number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const ofKind = (rows: readonly ClosureRow[], kind: WindowKind): ClosureRow[] => rows.filter((r) => r.window.kind === kind);

/** The OLS slope of `y` on `x`, with its standard error. */
const slopeOf = (x: readonly number[], y: readonly number[]): { slope: number; se: number } => {
  const mx = mean(x);
  const my = mean(y);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < x.length; i++) {
    sxx += ((x[i] as number) - mx) ** 2;
    sxy += ((x[i] as number) - mx) * ((y[i] as number) - my);
  }
  const slope = sxy / sxx;
  let sse = 0;
  for (let i = 0; i < x.length; i++) sse += ((y[i] as number) - my - slope * ((x[i] as number) - mx)) ** 2;
  return { slope, se: Math.sqrt(sse / (x.length - 2) / sxx) };
};

const declaredKeys: ReadonlySet<EntryKey> = new Set(ALL_ENTRIES.map((e) => e.key));

describe('windowsOf', () => {
  const slice = raceSlice();
  const windowsNow = (): Window[] => windowsOf(slice.projection);
  const byKind = (k: WindowKind): Window[] => windowsNow().filter((w) => w.kind === k);

  it('every stop is one stop window: its in-lap and its out-lap', () => {
    const stops = byKind('stop');
    expect(stops).toHaveLength(CARS);
    for (let slot = 0; slot < CARS; slot++) {
      const w = stops.filter((s) => s.car === carId(slot));
      expect(w).toHaveLength(1);
      expect([...(w[0] as Window).laps].sort((a, b) => a - b)).toEqual([inLapOf(slot), inLapOf(slot) + 1]);
    }
  });

  it('race laps 1–2 are one start window per car', () => {
    const starts = byKind('start');
    expect(starts).toHaveLength(CARS);
    for (const w of starts) expect([...w.laps].sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it("stintStart windows hold laps of their stint's first 3, stint windows its later laps", () => {
    for (const w of byKind('stintStart')) {
      const first = w.laps.every((n) => n <= inLapOf(w.car as number)) ? 1 : inLapOf(w.car as number) + 1;
      for (const n of w.laps) expect(n - first).toBeLessThan(3);
    }
    const later = byKind('stint');
    expect(later.length).toBeGreaterThan(0);
    for (const w of later) {
      const first = w.laps.every((n) => n <= inLapOf(w.car as number)) ? 1 : inLapOf(w.car as number) + 1;
      for (const n of w.laps) expect(n - first).toBeGreaterThanOrEqual(3);
    }
  });

  it('neutralised laps are their own window: one per car and SC or VSC phase, holding exactly its laps, in no other window', () => {
    const neutral = byKind('neutralised');
    expect(neutral).toHaveLength(2 * CARS);
    for (let slot = 0; slot < CARS; slot++) {
      const own = neutral.filter((w) => w.car === carId(slot)).map((w) => [...w.laps].sort((a, b) => a - b));
      expect(own).toEqual(expect.arrayContaining([[...SC_LAPS], [...VSC_LAPS]]));
    }
    for (const w of windowsNow()) {
      if (w.kind === 'neutralised') continue;
      for (const n of w.laps) expect(NEUTRAL.has(n), `${w.kind} window of car ${w.car} holds neutralised lap ${n}`).toBe(false);
    }
  });

  it('every lap is in at most one window', () => {
    const seen = new Set<string>();
    for (const w of windowsNow())
      for (const n of w.laps) {
        const k = `${w.car}/${n}`;
        expect(seen.has(k), `lap ${k} in two windows`).toBe(false);
        seen.add(k);
      }
    expect(seen.size).toBeLessThanOrEqual(CARS * LAPS);
  });
});

describe('closure', () => {
  it('a perfect model gives residuals within noise, also against the field', () => {
    const rows = rowsOf(raceSlice());
    for (const kind of CLOSED_KINDS) {
      const own = ofKind(rows, kind);
      expect(own.length, kind).toBeGreaterThan(2);
      const r = own.map((x) => x.residualMs);
      expect(Math.abs(mean(r)), `${kind} residual`).toBeLessThan(4 * se(r) + 1);
    }
    for (const kind of FIELD_KINDS) {
      const known_ = ofKind(rows, kind).map((x) => x.fieldResidualMs);
      expect(known_.every((x) => x.known), `${kind} field residuals known`).toBe(true);
      const f = known_.map((x) => (x as { value: number }).value);
      expect(Math.abs(mean(f)), `${kind} field residual`).toBeLessThan(4 * se(f) + 1);
    }
  });

  it("a field level the model does not hold shows in the residuals, not against the field's same laps", () => {
    const shift = 0.01;
    const rows = rowsOf(raceSlice({ fieldShift: shift }));
    for (const kind of CLOSED_KINDS) {
      for (const row of ofKind(rows, kind)) expect(row.residualMs, kind).toBeGreaterThan(0.5 * shift * T_MS * row.window.laps.length);
    }
    for (const kind of FIELD_KINDS) {
      const known_ = ofKind(rows, kind).map((x) => x.fieldResidualMs);
      expect(known_.every((x) => x.known), `${kind} field residuals known`).toBe(true);
      const f = known_.map((x) => (x as { value: number }).value);
      expect(Math.abs(mean(f)), `${kind} field residual`).toBeLessThan(4 * se(f) + 1);
    }
  });

  it("asks each car's values for the driver role of its laps, and the stop cost for each stop's condition", () => {
    const roles = new Map<number, Set<DriverRole>>();
    const conditions = new Set<string>();
    rowsOf(
      raceSlice(),
      (car, role) => {
        const set = roles.get(car as number) ?? new Set<DriverRole>();
        set.add(role);
        roles.set(car as number, set);
        return known(trueValues(car as number), 0);
      },
      (car, condition) => {
        conditions.add(condition);
        return trueStop(car, condition);
      },
    );
    for (let slot = 0; slot < CARS; slot++) expect([...(roles.get(slot) ?? [])]).toEqual([slot === HUMAN_SLOT ? 'human' : 'ai']);
    expect([...conditions]).toEqual(['green']);
  });

  it('a car whose values are unknown has no row; every other car keeps its rows (C3)', () => {
    const slice = raceSlice();
    const all = rowsOf(slice);
    const rows = rowsOf(slice, (car, role) => (car === carId(2) ? unknown('notApplicable') : valuesBy()(car, role)));
    expect(rows.some((r) => r.car === carId(2))).toBe(false);
    expect(rows.length).toBe(all.filter((r) => r.car !== carId(2)).length);
  });

  it('the warm-up term left out shows in stintStart and stop windows only', () => {
    const slice = raceSlice();
    const right = rowsOf(slice);
    const wrong = rowsOf(slice, valuesBy((slot) => ({ ...trueValues(slot), warmupMs: [0, 0] })));
    const d = diffsByKind(right, wrong);
    // every stop's out-lap is the new set's first lap: its lap-1 warm-up (900 ms) unexplained
    for (const { diff } of d.get('stop') ?? []) expect(diff).toBeCloseTo(900, 6);
    // the second stint's start holds its set's lap 2 (and lap 1 when the out-lap is in it too)
    const stintStart = d.get('stintStart') ?? [];
    expect(stintStart.filter((x) => x.diff >= 350 - 1e-6)).toHaveLength(CARS);
    for (const { diff } of stintStart) expect(diff).toBeGreaterThanOrEqual(-1e-6);
    for (const kind of ['stint', 'neutralised', 'start'] as const) for (const { diff } of d.get(kind) ?? []) expect(diff, kind).toBeCloseTo(0, 6);
  });

  it('a lane loss counted twice shows in stop windows only', () => {
    const slice = raceSlice();
    const right = rowsOf(slice);
    const wrong = rowsOf(slice, valuesBy(), () => known(stopCostOf({ ...TRUE_STOP, laneMs: 2 * TRUE_STOP.laneMs }), 0));
    const d = diffsByKind(right, wrong);
    expect(d.get('stop')).toHaveLength(CARS);
    for (const { diff } of d.get('stop') ?? []) expect(diff).toBeCloseTo(-TRUE_STOP.laneMs, 6);
    for (const kind of ['stintStart', 'stint', 'neutralised', 'start'] as const) for (const { diff } of d.get(kind) ?? []) expect(diff, kind).toBeCloseTo(0, 6);
  });

  describe("a fresh offset counts on the out-lap only from its first mini-sector boundary after pit exit (round 2 ruling Q1 b)", () => {
    const fresh = 0.02;
    const freshValues = valuesBy((slot) => ({ ...trueValues(slot), freshOffset: fresh }));

    it('the planted fresh offset closes every stop window; the whole out-lap counted would leave −f · T · freshOffset', () => {
      const rows = ofKind(rowsOf(raceSlice({ freshOffset: fresh, noiseMs: 0 }), freshValues), 'stop');
      expect(rows).toHaveLength(CARS);
      // counted over the whole out-lap, each stop window would be off by the stretch's share of the fresh offset
      const wholeLapMs = -(EXIT_BOUNDARY / MINI_SECTORS) * T_MS * fresh;
      expect(Math.abs(wholeLapMs)).toBeGreaterThan(100);
      for (const r of rows) expect(r.residualMs, `stop window of car ${r.car}`).toBeCloseTo(0, 3);
    });

    it('also within noise, also against the field', () => {
      const rows = rowsOf(raceSlice({ freshOffset: fresh }), freshValues);
      for (const kind of CLOSED_KINDS) {
        const r = ofKind(rows, kind).map((x) => x.residualMs);
        expect(Math.abs(mean(r)), `${kind} residual`).toBeLessThan(4 * se(r) + 1);
      }
      const f = ofKind(rows, 'stop').map((x) => x.fieldResidualMs);
      expect(f.every((x) => x.known)).toBe(true);
      const fv = f.map((x) => (x as { value: number }).value);
      expect(Math.abs(mean(fv)), 'stop field residual').toBeLessThan(4 * se(fv) + 1);
    });

    it('a stop whose pit exit no crossing locates has no row, never a stand-in (C3); every other window keeps its row', () => {
      const all = rowsOf(raceSlice({ freshOffset: fresh }), freshValues);
      const rows = rowsOf(raceSlice({ freshOffset: fresh, exitCrossings: false }), freshValues);
      expect(ofKind(rows, 'stop')).toHaveLength(0);
      expect(rows.length).toBe(all.filter((r) => r.window.kind !== 'stop').length);
    });
  });

  describe('a wrong loss scale (or curve) shows as a trend against wear in stint windows (item 23 on the learned model, R80)', () => {
    const slice = raceSlice();
    const lapOf = new Map((slice.projection.laps as readonly DeepReadonly<LapRecord>[]).map((l) => [`${l.carId}/${l.lapNumber}`, l]));
    /** Per stint row: its laps' mean wear and its residual per lap. */
    const trend = (rows: readonly ClosureRow[]) => {
      const own = ofKind(rows, 'stint');
      const x = own.map((r) => mean(r.window.laps.map((n) => wearOf(n, r.car as number))));
      const y = own.map((r) => r.residualMs / r.window.laps.length);
      for (const r of own) for (const n of r.window.laps) expect(lapOf.has(`${r.car}/${n}`)).toBe(true);
      return slopeOf(x, y);
    };

    it('the planted model shows no trend', () => {
      const t = trend(rowsOf(slice));
      expect(Math.abs(t.slope)).toBeLessThan(4 * t.se);
    });

    it('a loss scale too low leaves a rising residual', () => {
      const t = trend(rowsOf(slice, valuesBy((slot) => ({ ...trueValues(slot), lossScale: 0.8 }))));
      expect(t.slope).toBeGreaterThan(6 * t.se);
      expect(t.slope).toBeGreaterThan(0);
    });

    it('a loss scale too high leaves a falling residual', () => {
      const t = trend(rowsOf(slice, valuesBy((slot) => ({ ...trueValues(slot), lossScale: 1.6 }))));
      expect(t.slope).toBeLessThan(-6 * t.se);
    });

    it('a flat curve leaves a rising residual', () => {
      const t = trend(rowsOf(slice, valuesBy((slot) => ({ ...trueValues(slot), lossCurveMs: [0, 0, 0, 0, 0, 0, 0] }))));
      expect(t.slope).toBeGreaterThan(6 * t.se);
    });
  });

  // ported (FIXRUN5 D14): a race's first stint's stintStart window points at no warm-up term (its laps 1–2 are the
  // start's), so the table holds per kind but for that window
  it('each row names the entries of a fixed table per window kind', () => {
    const rows = rowsOf(raceSlice());
    const firstStint = (r: ClosureRow): boolean => r.window.kind === 'stintStart' && r.window.laps.every((n) => n <= inLapOf(r.car as number));
    for (const kind of KINDS) {
      const own = ofKind(rows, kind).filter((r) => !firstStint(r));
      expect(own.length, kind).toBeGreaterThan(0);
      const first = [...(own[0] as ClosureRow).entries].sort();
      expect(first.length, kind).toBeGreaterThan(0);
      for (const r of own) expect([...r.entries].sort(), kind).toEqual(first);
      for (const key of first) expect(declaredKeys.has(key), `${kind}: ${key} is a declared entry`).toBe(true);
    }
    const entriesOf = (kind: WindowKind): readonly EntryKey[] => (ofKind(rows, kind).filter((r) => !firstStint(r))[0] as ClosureRow).entries;
    expect(entriesOf('stop').some((k) => k.startsWith('pit-loss.laneMs.'))).toBe(true);
    expect(entriesOf('stop').some((k) => k.startsWith('tyre-warmup.'))).toBe(true);
    expect(entriesOf('stintStart').some((k) => k.startsWith('tyre-warmup.'))).toBe(true);
    expect(entriesOf('stint')).toContain('tyre-pace.lossScale');
    expect(entriesOf('stint').some((k) => k.startsWith('tyre-warmup.') || k.startsWith('pit-'))).toBe(false);
  });

  describe('the table points at the run5 terms (FIXRUN5 D14; run5 revision §2.1, §2.2, §2.4)', () => {
    const rows = rowsOf(raceSlice());
    const entriesOf = (kind: WindowKind, pick: (r: ClosureRow) => boolean = () => true): EntryKey[] => [...((ofKind(rows, kind).filter(pick)[0] as ClosureRow).entries)].sort();

    it('a start window points at the standing start: race-start.lap1Ms, .gridSlopeMs, .lap2Ms, .driverMs (R82)', () => {
      expect(entriesOf('start')).toEqual(['race-start.driverMs', 'race-start.gridSlopeMs', 'race-start.lap1Ms', 'race-start.lap2Ms']);
    });

    it("a neutralised window points at R83's terms: the SC queue's pace, the closing pace, the queue gap, the VSC pace", () => {
      expect(entriesOf('neutralised')).toEqual(['race-hazard.scDeltaFactor', 'race-hazard.scPaceFactor', 'race-hazard.scQueueGapMs', 'race-hazard.vscPaceFactor']);
    });

    it("a stop window points at the stop mixture (R87), not the retired pit-stop.stopMs / .noiseMs; the lane loss's keys stay", () => {
      const stop = entriesOf('stop');
      for (const k of ['pit-stop.levelMs.1', 'pit-stop.levelMs.2', 'pit-stop.levelMs.3', 'pit-stop.levelJitterMs', 'pit-stop.levelOdds.1', 'pit-stop.levelOdds.2', 'pit-stop.driverLevelOdds.1', 'pit-stop.driverLevelOdds.2'])
        expect(stop, k).toContain(k);
      expect(stop).not.toContain('pit-stop.stopMs');
      expect(stop).not.toContain('pit-stop.noiseMs');
      for (const k of ['pit-loss.laneMs.green', 'pit-loss.laneMs.vsc', 'pit-loss.laneMs.sc', 'pit-loss.inLapShare']) expect(stop, k).toContain(k);
    });

    it("a race's first stint's stintStart window (after the start's laps 1–2) points at no tyre-warmup.* term; a later stint's does", () => {
      const first = entriesOf('stintStart', (r) => r.window.laps.every((n) => n <= inLapOf(r.car as number)));
      const later = entriesOf('stintStart', (r) => r.window.laps.every((n) => n > inLapOf(r.car as number)));
      expect(first.some((k) => k.startsWith('tyre-warmup.'))).toBe(false);
      expect(later.some((k) => k.startsWith('tyre-warmup.'))).toBe(true);
      // the fresh offset still acts on the first stint's laps
      expect(first).toContain('tyre-pace.freshOffset');
    });
  });

  describe("a stop window's row carries its stop's cost as subtracted: lane, stationary, remainder (FIXRUN5 D10; R87)", () => {
    const LEVELS = [2000, 2500, 3000] as const;
    const CHANCES = [0.2, 0.3, 0.5] as const;
    const MEAN = LEVELS.reduce((a, l, i) => a + l * (CHANCES[i] as number), 0);
    const mixture = (): Known<StopCost> =>
      known(mixtureStopCostOf({ laneMs: TRUE_STOP.laneMs, levelMs: LEVELS, probabilities: CHANCES, jitterMs: 20, releaseGapMs: TRUE_STOP.releaseGapMs, inLapShare: TRUE_STOP.inLapShare }), 0);
    // every car's stationary time the mixture's mean: the planted model closes every stop window exactly
    const slice = raceSlice({ noiseMs: 0, stopOf: () => ({ laneMs: TRUE_STOP.laneMs, stationaryMs: MEAN, inLapShare: TRUE_STOP.inLapShare }) });
    const rows = rowsOf(slice, valuesBy(), mixture);

    it("the mixture's mean closes every stop window", () => {
      const stops = ofKind(rows, 'stop');
      expect(stops).toHaveLength(CARS);
      for (const r of stops) expect(r.residualMs, `car ${r.car}`).toBeCloseTo(0, 3);
    });

    it("each stop row's detail: the lane loss, the stationary time (the mixture's mean), the remainder (the out-lap's lap-1 warm-up outside the stretch)", () => {
      for (const r of ofKind(rows, 'stop')) {
        expect(r.stop, `car ${r.car}`).toBeDefined();
        expect(r.stop?.laneMs).toBeCloseTo(TRUE_STOP.laneMs, 6);
        expect(r.stop?.stationaryMs).toBeCloseTo(MEAN, 6);
        expect(r.stop?.remainderMs).toBeCloseTo(trueValues(r.car as number).warmupMs[0], 6);
      }
    });

    it('a row without a modelled stop carries no stop detail', () => {
      for (const r of rows) if (r.window.kind !== 'stop') expect(r.stop, `${r.window.kind} car ${r.car}`).toBeUndefined();
    });
  });

  describe('a stop under SC inside a neutralised window subtracts its own condition\'s cost (FIXRUN5 D7)', () => {
    // slot 0 stops under the SC: in-lap 20, out-lap 21, both SC laps, so both in its SC window
    const SC_STOPPER = 0;
    const slice = raceSlice({ stopLap: (slot) => (slot === SC_STOPPER ? SC_LAPS[0] : inLapOf(slot)) });
    const scLane = 12_000;
    const byCondition =
      (lane: number) =>
      (_car: CarId, condition: 'green' | 'vsc' | 'sc'): Known<StopCost> =>
        known(stopCostOf({ ...TRUE_STOP, laneMs: condition === 'sc' ? lane : TRUE_STOP.laneMs }), 0);

    it('the premise: the stop lies inside the car\'s SC window and in no stop window', () => {
      const windows = windowsOf(slice.projection).filter((w) => w.car === carId(SC_STOPPER));
      expect(windows.some((w) => w.kind === 'stop')).toBe(false);
      expect(windows.find((w) => w.kind === 'neutralised' && w.laps.includes(SC_LAPS[0]))?.laps).toEqual([...SC_LAPS]);
    });

    it("the stop cost is asked for the stop's own condition, sc", () => {
      const asked: string[] = [];
      rowsOf(slice, valuesBy(), (car, condition) => {
        if (car === carId(SC_STOPPER)) asked.push(condition);
        return trueStop(car, condition);
      });
      expect(asked).toContain('sc');
    });

    it("the SC window holding the stop moves by its SC lane loss, every other window not at all", () => {
      const right = rowsOf(slice, valuesBy(), byCondition(scLane));
      const wrong = rowsOf(slice, valuesBy(), byCondition(2 * scLane));
      const d = diffsByKind(right, wrong);
      for (const { row, diff } of d.get('neutralised') ?? []) {
        const holds = row.car === carId(SC_STOPPER) && row.window.laps.includes(SC_LAPS[0]);
        expect(diff, `neutralised car ${row.car} laps ${row.window.laps.join(',')}`).toBeCloseTo(holds ? -scLane : 0, 6);
      }
      for (const kind of ['stop', 'stintStart', 'stint', 'start'] as const) for (const { diff } of d.get(kind) ?? []) expect(diff, kind).toBeCloseTo(0, 6);
    });
  });

  // R83's queue state, one owner (run5 revision §2.2; C43; FIXRUN5 review finding 2): the closure prices a neutralised
  // lap with `queueStates`' state, so a lap behind a queued car is in the queue (at the queue's pace), never closing.
  describe('a neutralised lap behind a queued car is priced in the queue (R83; C43)', () => {
    // the planted neutralised pace (this test's own): every car's SC lap T · SC_PACE, its VSC lap T · VSC_PACE (the
    // queue moves as one); the queue gap 0, so a car priced as closing would gain its whole gap (10 ms) on the lap
    const NV = { scPaceFactor: 1.31, scDeltaFactor: 1.12, scQueueGapMs: 0, vscPaceFactor: 1.23 } as const;
    const slice = raceSlice({
      noiseMs: 0,
      neutralisedMs: (_n, _slot, kind, v) => v.baseMs * (kind === 'SC' ? NV.scPaceFactor : NV.vscPaceFactor),
    });
    const values = (car: CarId): Known<ClosureLapValues> => known({ ...trueValues(car as number), neutralised: known({ ...NV }, 0) }, 0);
    const rows = closure(slice, values, trueStop, windowsOf(slice.projection));

    it('the premise: the world’s SC laps are in the queue by the one rule, every car behind the leader 10 ms behind the car ahead', () => {
      const states = queueStates(currentLaps(slice.projection.laps as readonly LapRecord[]), {
        maxGapMs: RACE_HAZARD_CONFIG.defaults.scQueueMaxGapMs,
        maxGapChangeMs: RACE_HAZARD_CONFIG.defaults.scQueueMaxGapChangeMs,
      });
      for (let slot = 0; slot < CARS; slot++) {
        for (const n of SC_LAPS) {
          const s = states.get(carId(slot))?.get(n);
          expect(s?.inQueue, `slot ${slot} lap ${n}`).toBe(true);
          expect(s?.gapAheadMs ?? null, `slot ${slot} lap ${n}`).toBe(slot === 0 ? null : 10);
        }
      }
    });

    it('every car’s SC window closes: each of its laps priced at T · scPaceFactor, none closing up', () => {
      const sc = ofKind(rows, 'neutralised').filter((r) => r.window.laps.some((n) => (SC_LAPS as readonly number[]).includes(n)));
      expect(sc).toHaveLength(CARS);
      for (const r of sc) expect(r.residualMs, `car ${r.car}`).toBeCloseTo(0, 6);
    });
  });
});

describe('closureSummary', () => {
  /** Rows of one kind with the given residuals (field residuals half of them). */
  const rowsWith = (kind: WindowKind, residuals: readonly number[]): ClosureRow[] =>
    residuals.map((r, i) => ({ window: { kind, car: carId(i), laps: [5] }, car: carId(i), residualMs: r, fieldResidualMs: known(r / 2, 0), entries: [] }));

  it('rows split by race-length setting, pooled across tracks, and by track, pooled across settings', () => {
    const sessions = [
      { slice: raceSlice({ uid: 'a-short', track: 'track:3', raceLength: 'short' }), rows: rowsWith('stint', [90, 110]) },
      { slice: raceSlice({ uid: 'b-short', track: 'track:5', raceLength: 'short' }), rows: rowsWith('stint', [80, 120]) },
      { slice: raceSlice({ uid: 'a-full', track: 'track:3', raceLength: 'full' }), rows: rowsWith('stint', [-40, -60]) },
      { slice: raceSlice({ uid: 'b-full', track: 'track:5', raceLength: 'full' }), rows: [...rowsWith('stint', [-50, -50]), ...rowsWith('stop', [300, 500])] },
    ];
    const s = closureSummary(sessions);

    const short = s.bySetting.find((c) => c.kind === 'stint' && c.raceLength === 'short');
    const full = s.bySetting.find((c) => c.kind === 'stint' && c.raceLength === 'full');
    expect(short?.n).toBe(4);
    expect(short?.meanMs).toBeCloseTo(100, 9);
    expect(short?.seMs).toBeCloseTo(Math.sqrt(1000 / 3 / 4), 9); // sample sd of 90, 110, 80, 120 over √4
    expect(short?.fieldMeanMs).toEqual(known(expect.closeTo(50, 9) as number, 0));
    expect(full?.n).toBe(4);
    expect(full?.meanMs).toBeCloseTo(-50, 9);
    expect(s.bySetting.find((c) => c.kind === 'stop' && c.raceLength === 'full')?.meanMs).toBeCloseTo(400, 9);
    expect(s.bySetting.some((c) => c.kind === 'stop' && c.raceLength === 'short')).toBe(false);

    const t3 = s.byTrack.find((c) => c.kind === 'stint' && c.track === 'track:3');
    const t5 = s.byTrack.find((c) => c.kind === 'stint' && c.track === 'track:5');
    expect(t3?.n).toBe(4);
    expect(t3?.meanMs).toBeCloseTo(25, 9);
    expect(t5?.meanMs).toBeCloseTo(25, 9);
    expect(s.byTrack.find((c) => c.kind === 'stop' && c.track === 'track:5')?.n).toBe(2);
  });

  describe('per-row detail and the ± by session (FIXRUN5 D10)', () => {
    const sessions = [
      { slice: raceSlice({ uid: 'a-short', track: 'track:3', raceLength: 'short' }), rows: rowsWith('stint', [90, 110]) },
      { slice: raceSlice({ uid: 'b-short', track: 'track:5', raceLength: 'short' }), rows: rowsWith('stint', [80, 120]) },
      { slice: raceSlice({ uid: 'a-full', track: 'track:3', raceLength: 'full' }), rows: rowsWith('stint', [-40, -60]) },
      { slice: raceSlice({ uid: 'b-full', track: 'track:5', raceLength: 'full' }), rows: [...rowsWith('stint', [-50, -50]), ...rowsWith('stop', [300, 500])] },
    ];
    const s = closureSummary(sessions);

    it('bySession: every session in order, its name, track and setting, its rows as closure gave them (the --json detail)', () => {
      expect(s.bySession?.map((x) => x.session)).toEqual(['a-short/w-a-short', 'b-short/w-b-short', 'a-full/w-a-full', 'b-full/w-b-full']);
      expect(s.bySession?.map((x) => x.track)).toEqual(['track:3', 'track:5', 'track:3', 'track:5']);
      expect(s.bySession?.map((x) => x.raceLength)).toEqual(['short', 'short', 'full', 'full']);
      s.bySession?.forEach((x, i) => expect(x.rows).toEqual((sessions[i] as { rows: ClosureRow[] }).rows));
    });

    it("each cell's effective n by session and its ± from the sessions' mean residuals", () => {
      // track 3's stint cell: sessions a-short (mean 100) and a-full (mean −50)
      const t3 = s.byTrack.find((c) => c.kind === 'stint' && c.track === 'track:3');
      expect(t3?.sessions).toBe(2);
      expect(t3?.sessionSeMs).toBeCloseTo(Math.sqrt(((100 - 25) ** 2 + (-50 - 25) ** 2) / 1) / Math.sqrt(2), 9);
      // the short setting's stint cell: two sessions, both at mean 100
      const short = s.bySetting.find((c) => c.kind === 'stint' && c.raceLength === 'short');
      expect(short?.sessions).toBe(2);
      expect(short?.sessionSeMs).toBeCloseTo(0, 9);
      // one session: an infinite ±
      const stop = s.byTrack.find((c) => c.kind === 'stop' && c.track === 'track:5');
      expect(stop?.sessions).toBe(1);
      expect(stop?.sessionSeMs).toBe(Infinity);
    });
  });

  it("a session without a known setting is its own 'unknown' cell, never merged into a setting", () => {
    const s = closureSummary([
      { slice: raceSlice({ uid: 'x', raceLength: 'full' }), rows: rowsWith('start', [10, 20]) },
      { slice: raceSlice({ uid: 'y', raceLength: 'unknown' }), rows: rowsWith('start', [1000, 1000]) },
    ]);
    expect(s.bySetting.find((c) => c.kind === 'start' && c.raceLength === 'full')?.meanMs).toBeCloseTo(15, 9);
    expect(s.bySetting.find((c) => c.kind === 'start' && c.raceLength === 'unknown')?.meanMs).toBeCloseTo(1000, 9);
  });
});
