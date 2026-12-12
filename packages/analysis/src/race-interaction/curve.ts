// The pass curve's one-session fits (race model Plan 2 E17; math §2.8; C43, C47; rulings Q1 (a), Q2 (a), Q3 (a), Q4
// (a)): a held braking zone is a pass with chance cap · σ(−passDifficulty + racecraft(follower) + slope · advantage +
// drsFactor · [DRS]), the cap, the slope and the DRS factor the effective config's (C5's curve, `passCurveFromProfiles`),
// the leader's racecraft never entering. Each fit is the shared logistic family's one-parameter capped fit (C43: one
// owner of logistic fitting), every known part of a zone's log-odds its fixed offset.
//  - The pass difficulty of a session: the level over the AI-driven followers' zones (human-driven ones never enter,
//    the cut, R60), each offset by its follower's learned racecraft (R44: `subtracts`), negated; its sensitivity to a
//    follower's racecraft the caller's §8.1 secant (two fits at the read's points).
//  - A driver role's racecraft in a session: the level over its own zones, plus the session's pass difficulty (read);
//    its sensitivity to that difficulty 1.
import type { EngineView } from '@pitwall/engine/readers';
import { logistic, type LogisticRow } from '../shared/estimation/index.ts';
import { configOf } from './bands.ts';
import type { ZoneRow } from './zones.ts';

/** The curve's fixed parts (the effective config's, C47). */
export type FixedCurve = { cap: number; slopePerMs: number; drsFactor: number };

export const fixedCurveOf = (config: EngineView['config']): FixedCurve => {
  const c = configOf(config);
  return { cap: c.passCap, slopePerMs: c.passSlopePerMs, drsFactor: c.drsPassFactor };
};

/** A zone's log-odds besides the level and the racecraft: slope · advantage + the DRS factor where DRS led into it. */
const knownPart = (row: ZoneRow, curve: FixedCurve): number => curve.slopePerMs * row.advantageMs + (row.drs ? curve.drsFactor : 0);

/** A session value ± its variance, the zones it rests on, and its sensitivities (per follower profile, or to the difficulty). */
export type SessionFit = { value: number; variance: number; zones: number };

/**
 * The session's pass difficulty from the AI-driven followers' `rows` (each `racecraft(profile)` its offset), with the
 * followers whose racecraft it subtracted; undefined without a zone.
 */
export function difficultyFit(rows: readonly ZoneRow[], curve: FixedCurve, racecraft: (profile: string) => number): (SessionFit & { followers: ReadonlySet<string> }) | undefined {
  const ai = rows.filter((r) => r.role === 'ai');
  const stat: LogisticRow[] = ai.map((r) => ({ x: r.advantageMs, passed: r.passed, w: 1, offset: knownPart(r, curve) + racecraft(r.profile) }));
  const fit = logistic.level(stat, { cap: curve.cap });
  if (fit === undefined) return undefined;
  return { value: -fit.level, variance: 1 / fit.information, zones: ai.length, followers: new Set(ai.map((r) => r.profile)) };
}

/** A driver role's racecraft in the session from its own `rows`, at the session's pass difficulty `difficulty`; undefined without a zone. */
export function racecraftFit(rows: readonly ZoneRow[], curve: FixedCurve, difficulty: number): SessionFit | undefined {
  const stat: LogisticRow[] = rows.map((r) => ({ x: r.advantageMs, passed: r.passed, w: 1, offset: knownPart(r, curve) }));
  const fit = logistic.level(stat, { cap: curve.cap });
  if (fit === undefined) return undefined;
  return { value: fit.level + difficulty, variance: 1 / fit.information, zones: rows.length };
}
