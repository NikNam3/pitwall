// The closure tests the run5 terms (FIXRUN5 lane CHECK; run5 revision §2.1, §2.2, §2.4, §5, §6 D6, D7, D14; C43,
// C62a "In a run", C86), through `closureFolds` on the closure's level world (`closure-world.ts`, `terms`: every value
// the model's own, the run5 terms planted in the races and declared at the planted values):
// - a start window closes with the standing start (`race-start.lap1Ms` at grid slot 1, `.gridSlopeMs` per slot behind
//   it, `.lap2Ms`; R82), every grid slot alike;
// - a neutralised window closes with R83's terms through `neutralisedLapMs` (every car in the SC queue: T_s ·
//   `scPaceFactor`; under the VSC T_s · `vscPaceFactor`);
// - a stop under the SC inside its neutralised window closes with its own condition's cost (`pit-loss.laneMs.sc`, the
//   stop mixture; D7); every green stop window closes with the green lane loss and the mixture;
// - D6: a held race observes its own level (R88) as of each window's start: only its laps before the window, so a
//   level change within the race shows in full in the first window after it (out of sample) and shrinks as the race's
//   later laps teach it, while every window before it closes.
// Synthetic sessions only (C84); every number planted (no research value).
import { describe, expect, it } from 'vitest';
import type { ClosureRow, WindowKind } from '@pitwall/analysis';
import { closureFolds, type ClosureSession } from '../../../src/profiles/check/closure.ts';
import { memoryStatsCache, sessionName } from '../../../src/profiles/learn/chain.ts';
import { SC_LAPS, T_MS } from '../../../../../packages/analysis/test/shared/closure/support.ts';
import { BASE_ID, closureWorld, NOISE_MS, SC_STOPPER, START, type WorldRound } from './closure-world.ts';

const FLAT: readonly WorldRound[] = [
  { round: 'r0', levelMs: T_MS },
  { round: 'r1', levelMs: T_MS },
  { round: 'r2', levelMs: T_MS },
  { round: 'hi', levelMs: T_MS },
];

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const se = (xs: readonly number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const perLap = (rows: readonly ClosureRow[]): number[] => rows.map((r) => r.residualMs / r.window.laps.length);
const ofKind = (rows: readonly ClosureRow[], kind: WindowKind): ClosureRow[] => rows.filter((r) => r.window.kind === kind);
const races = (folds: readonly ClosureSession[]): ClosureSession[] => folds.filter((f) => f.slice.kind === 'race');
const nameOf = (f: ClosureSession): string => sessionName(f.slice.ref);

describe('closureFolds with the run5 terms planted: every window kind closes (D14, D7)', () => {
  const world = closureWorld(FLAT, { terms: true });
  const folds = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);

  it("every race's start windows close, each car's alone, the back of the grid's as the pole's (race-start.*, R82)", () => {
    for (const f of races(folds)) {
      const starts = ofKind(f.rows, 'start');
      expect(starts.length, nameOf(f)).toBeGreaterThan(2);
      for (const r of starts) {
        // without the start term the back slot's two laps would carry lap1Ms + 5 · gridSlopeMs + lap2Ms
        expect(Math.abs(r.residualMs), `${nameOf(f)} start car ${r.car}: ${r.residualMs}`).toBeLessThan(5 * NOISE_MS);
      }
      expect(START.lap1Ms + 5 * START.gridSlopeMs + START.lap2Ms).toBeGreaterThan(20 * NOISE_MS);
    }
  });

  it("every race's neutralised windows close: the SC queue's pace and the VSC's (R83, through neutralisedLapMs)", () => {
    for (const f of races(folds)) {
      const neutral = ofKind(f.rows, 'neutralised');
      expect(neutral.length, nameOf(f)).toBeGreaterThan(2);
      for (const r of neutral) expect(Math.abs(r.residualMs) / r.window.laps.length, `${nameOf(f)} neutralised car ${r.car} laps ${r.window.laps.join(',')}`).toBeLessThan(4 * NOISE_MS);
    }
  });

  it("the stop under the SC closes inside its neutralised window: its SC lane loss and the mixture subtracted (D7)", () => {
    for (const f of races(folds)) {
      const own = ofKind(f.rows, 'neutralised').find((r) => (r.car as number) === SC_STOPPER && r.window.laps.includes(SC_LAPS[0]));
      expect(own, `${nameOf(f)}: the SC stopper's SC window`).toBeDefined();
      expect(Math.abs((own as ClosureRow).residualMs), `${nameOf(f)} SC stop window ${(own as ClosureRow).residualMs}`).toBeLessThan(5 * NOISE_MS);
    }
  });

  it('every green stop window closes: the green lane loss, its in-lap share and the stop mixture (R87)', () => {
    for (const f of races(folds)) {
      const stops = ofKind(f.rows, 'stop');
      expect(stops.length, nameOf(f)).toBeGreaterThan(2);
      for (const r of stops) expect(Math.abs(r.residualMs), `${nameOf(f)} stop car ${r.car}: ${r.residualMs}`).toBeLessThan(5 * NOISE_MS);
    }
  });

  it('stintStart and stint windows close within noise in every session', () => {
    for (const f of folds)
      for (const kind of ['stintStart', 'stint'] as const) {
        const r = perLap(ofKind(f.rows, kind));
        expect(r.length, `${nameOf(f)} ${kind}`).toBeGreaterThan(2);
        expect(Math.abs(mean(r)), `${nameOf(f)} ${kind} residual per lap ${mean(r)}`).toBeLessThan(4 * se(r) + 1);
      }
  });
});

describe('closureFolds: a held race observes its own level as of each window\'s start (D6, R88)', () => {
  // round hi's race runs GAP above its round's level from lap JUMP on; the session level free to follow it (a wide τ_S)
  const GAP = 0.015;
  const JUMP = 6;
  const world = closureWorld(FLAT, { jump: { round: 'hi', fromLap: JUMP, gap: GAP }, tau: { round: 0.0005, session: 0.02 } });
  const folds = closureFolds(world.sessions, world.chain, memoryStatsCache(), [BASE_ID]);
  const race = folds.find((f) => f.slice.round === 'hi' && f.slice.kind === 'race') as ClosureSession;
  const stint = ofKind(race?.rows ?? [], 'stint');
  const at = (pick: (lap: number) => boolean): number[] => perLap(stint.filter((r) => r.window.laps.every(pick)));

  it('the premise: round hi\'s race has stint windows before the change, at its first lap and late in the race', () => {
    expect(race).toBeDefined();
    expect(at((n) => n < JUMP).length).toBeGreaterThan(2);
    expect(at((n) => n === JUMP).length).toBeGreaterThan(2);
    expect(at((n) => n >= 25).length).toBeGreaterThan(2);
  });

  it('every window before the change closes within noise (its level from the laps before it; never the later laps)', () => {
    const r = at((n) => n < JUMP);
    expect(Math.abs(mean(r)), `before: ${mean(r)}`).toBeLessThan(4 * se(r) + 1);
  });

  it("the first window after the change carries the change in full: no lap of its own in its level (out of sample)", () => {
    const r = at((n) => n === JUMP);
    expect(mean(r), `lap ${JUMP}: ${mean(r)}`).toBeGreaterThan(0.92 * GAP * T_MS);
  });

  it("late windows carry less of it: the race's laps since the change teach its level (its own observation, R88)", () => {
    const first = mean(at((n) => n === JUMP));
    const late = mean(at((n) => n >= 25));
    expect(late, `late ${late} vs first ${first}`).toBeLessThan(0.5 * first);
    expect(late).toBeGreaterThan(0);
  });
});
