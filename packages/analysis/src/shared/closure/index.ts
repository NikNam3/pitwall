// The closure check (race model Plan 2 Task X1; math §3.2 "Wear within a stint", R36, R50, R56): per window of a
// session, what happened minus the model's terms (C1's lap formula, C2's stop cost), also against the field's same
// laps, with the entries a residual in that window kind points at. A diagnostic: stores and publishes nothing (C47).
//
// TEST PHASE: type-only declarations; the implement phase writes the bodies.
import type { CarId, EntryKey, Known, ProfileId, RaceLength, StopCost } from '@pitwall/domain';
import type { DeepReadonly, Projection, SessionSlice } from '@pitwall/engine/readers';
import type { StopCondition } from '../slices/conditions.ts';
import type { DriverRole } from '../slices/driven.ts';
import type { LapValues } from '../lap-formula/index.ts';

/** The window kinds: a stop's in- and out-lap; a stint's first 3 laps; a stint's later laps; an SC or VSC phase; race laps 1–2. */
export type WindowKind = 'stop' | 'stintStart' | 'stint' | 'neutralised' | 'start';

/** The window kinds in report order. */
export declare const WINDOW_KINDS: readonly WindowKind[];

/** One window: one car's laps (lap numbers, current versions, C25) of one kind. */
export type Window = { kind: WindowKind; car: CarId; laps: readonly number[] };

/** A window's closure: the residual summed over its laps, the same against the field's same laps, the entries it points at. */
export type ClosureRow = { window: Window; car: CarId; residualMs: number; fieldResidualMs: number; entries: EntryKey[] };

/** The windows of a session's projection (C25, C26: through the projection helpers only). */
export declare function windowsOf(projection: DeepReadonly<Projection>): Window[];

/**
 * Per window the closure row: what happened minus the model's terms. `values` gives a car's learned lap values for a
 * driver role, `stop` a car's stop cost in a condition; an unknown one leaves the window out (C3).
 */
export declare function closure(
  slice: DeepReadonly<SessionSlice>,
  values: (car: CarId, role: DriverRole) => Known<LapValues>,
  stop: (car: CarId, condition: StopCondition) => Known<StopCost>,
  windows: readonly Window[],
): ClosureRow[];

/** One cell of the report: mean residual ± SE (sample standard deviation / √n) over its rows, and the same against the field. */
export type ClosureStat = { n: number; meanMs: number; seMs: number; fieldMeanMs: number; fieldSeMs: number };

/** A cell per window kind and track (the slice's association's track; every setting pooled). */
export type ClosureTrackCell = ClosureStat & { kind: WindowKind; track: ProfileId };

/** A cell per window kind and race-length setting (the slice's `settings.raceLength`), pooled across tracks (R50, R56). */
export type ClosureSettingCell = ClosureStat & { kind: WindowKind; raceLength: RaceLength | 'unknown' };

export type ClosureSummary = { byTrack: ClosureTrackCell[]; bySetting: ClosureSettingCell[] };

/** The report over sessions' rows: per window kind and track, and per window kind and race-length setting pooled across tracks. */
export declare function closureSummary(sessions: readonly { slice: DeepReadonly<SessionSlice>; rows: readonly ClosureRow[] }[]): ClosureSummary;
