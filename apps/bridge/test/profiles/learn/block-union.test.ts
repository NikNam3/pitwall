// D4 (run5 revision D4): a block's entries fit as one group over the union of their sessions; never a partial block.
// `track-evolution.fuelEffect` (γ, taught by practice and race) and `track-evolution.evolution` (taught by practice,
// qualifying and race) are one block of one estimator: with a qualifying in the rounds, their `teaches` differ, and both
// must still be learned from planted data through the real chain.
//
// The real `track-evolution.fuel-evolution` estimator, its `tyre-pace` reads stand-ins (the snapshot's planted values,
// `valuesFor`). Synthetic sessions only, no data dir, no profile file, no storage (C84); the planted γ and evolution
// are the test support's own (`PLANTED`), never a research value.
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES, TRACK_EVOLUTION_ESTIMATORS } from '@pitwall/analysis';
import { LEARN_HYPER_DEFAULTS, type ProfileId, type SessionRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { CTX as ANALYSIS_CTX, evoSession, EVOLUTION, FUEL_EFFECT, ID, PLANTED, TYRE_PACE_IDS, valuesFor } from '../../../../../packages/analysis/test/track-evolution/support.ts';
import { runChain, sessionName, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { declaredOf, num, recordingCache } from './support.ts';

const standIn = (id: string): Estimator<unknown> => ({
  id,
  unit: 'stand-in',
  entries: [],
  isolatedBy: 'nothing: a stand-in that learns no value',
  reads: [],
  kind: 'quick',
  version: 1,
  parents: {},
  measure: () => [],
  empty: [],
  combine: (a: unknown) => a,
  subtract: (a: unknown) => a,
  discount: (a: unknown) => a,
  estimate: () => ({}),
  fromValue: () => [],
  observe: () => ({ values: {}, blocks: [] }),
});

const real = (): Estimator<unknown> => {
  const e = (TRACK_EVOLUTION_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === ID);
  if (e === undefined) throw new Error(`no estimator ${ID}`);
  return e;
};

/** Two rounds per planted track, each two practices, a qualifying and a race at the track's planted γ and evolution. */
function sessions(): ChainSession[] {
  const rng = createRng(5203);
  const out: DeepReadonly<SessionSlice>[] = [];
  PLANTED.forEach((t, i) => {
    for (const r of [0, 1]) {
      const weekend = `w-${t.track}-${i}-${r}`;
      const base = { track: t.track, tMs: t.tMs, rng, evolution: t.evolution, gamma: t.gamma, weekend };
      out.push(
        evoSession({ ...base, ref: `${t.track}-${r}-p1`, kind: 'practice', startedAt: `2026-11-1${r}T10:00:00Z` }),
        evoSession({ ...base, ref: `${t.track}-${r}-p2`, kind: 'practice', startedAt: `2026-11-1${r}T14:00:00Z` }),
        evoSession({ ...base, ref: `${t.track}-${r}-q`, kind: 'qualifying', startedAt: `2026-11-1${r}T16:00:00Z` }),
        evoSession({ ...base, ref: `${t.track}-${r}-r`, kind: 'race', startedAt: `2026-11-1${r}T18:00:00Z` }),
      );
    }
  });
  return out.map((slice) => ({ ref: slice.ref as SessionRef, slice, round: slice.round, open: false, gameVersion: null }));
}

describe('D4: a block fits as one group over the union of its sessions (run5 revision D4)', () => {
  const list = sessions();
  const planted = valuesFor();
  const fallback = declaredOf(ALL_ENTRIES);
  const declared: ReadValue = (profile, key) => planted[profile]?.[key] ?? fallback(profile, key);
  const result = runChain({
    estimators: [...Object.values(TYRE_PACE_IDS).map(standIn), real()],
    sessions: list,
    hyper: LEARN_HYPER_DEFAULTS,
    excluded: () => false,
    declared,
    ctx: { ...ANALYSIS_CTX, hyper: LEARN_HYPER_DEFAULTS },
    stats: recordingCache(),
    entries: ALL_ENTRIES,
    rulesVersion: 'rules-d4',
  });

  it('with a qualifying in every round, both γ and evolution are learned on each planted track', () => {
    for (const t of PLANTED) {
      for (const key of [FUEL_EFFECT, EVOLUTION]) {
        const v = result.values[t.track as ProfileId]?.[key];
        expect(v, `${t.track} ${key}`).toBeDefined();
        expect(v?.source.kind, `${t.track} ${key}`).toBe('learned');
        expect(result.noData, `${t.track} ${key}`).not.toContain(`${t.track}|${key}`);
      }
    }
  });

  // evolution: one race-length setting per track, so a track's value is honestly pooled toward the population; the
  // check is recovery within 2 of its reported total spreads, and an honest spread: narrower than the prior's (the
  // data taught something)
  it('the planted γ and evolution come back (evolution within 2 reported spreads, its spread narrower than the prior’s)', () => {
    for (const t of PLANTED) {
      const gamma = num(result.values[t.track as ProfileId]?.[FUEL_EFFECT]);
      const evo = result.values[t.track as ProfileId]?.[EVOLUTION];
      const evolution = num(evo);
      const total = evo?.total ?? Infinity;
      const prior = declared(t.track as ProfileId, EVOLUTION)?.total;
      expect(Math.abs(gamma - t.gamma), `${t.track} γ ${gamma} vs ${t.gamma}`).toBeLessThan(0.25 * t.gamma);
      expect(Math.abs(evolution - t.evolution), `${t.track} evolution ${evolution} vs ${t.evolution}, total ${total}`).toBeLessThanOrEqual(2 * total);
      expect(prior, `${t.track} evolution's prior`).toBeDefined();
      expect(total, `${t.track} evolution's total ${total} vs the prior's ${prior}`).toBeLessThan(prior ?? 0);
    }
  });

  it('evolution learns from every session of the union, the qualifyings included; γ never from a qualifying (its teaches)', () => {
    for (const t of PLANTED) {
      const evo = result.values[t.track as ProfileId]?.[EVOLUTION];
      const fuel = result.values[t.track as ProfileId]?.[FUEL_EFFECT];
      const names = (v: typeof evo): string[] => (v?.source.kind === 'learned' ? v.source.sessions.map((s) => sessionName(s.ref)).sort() : []);
      const own = list.filter((s) => s.slice.association.track === t.track);
      expect(names(evo)).toEqual(own.map((s) => sessionName(s.ref)).sort());
      expect(names(fuel).length).toBeGreaterThan(0);
      for (const s of own.filter((x) => x.slice.kind === 'qualifying')) expect(names(fuel)).not.toContain(sessionName(s.ref));
    }
  });
});
