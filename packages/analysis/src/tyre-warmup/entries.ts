// `tyre-warmup`'s entries (race model, Plan 1 F8; estimator task E10): a set's cold-tyre loss on its first two laps;
// after a stop only the out-lap outside the pit-exit stretch, which the lane loss covers (design §8). Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const LAPS = { lap1: 'the out-lap outside the pit-exit stretch, or a new set’s first lap', lap2: "a set's second lap" } as const;

export const TYRE_WARMUP_ENTRIES: readonly EntryDeclaration[] = withTau(
  (['lap1', 'lap2'] as const).map(
    (lap): EntryDeclaration => ({
      key: `tyre-warmup.${lap}`,
      type: 'tyre',
      owner: 'tyre-warmup',
      estimator: `tyre-warmup.${lap === 'lap1' ? 'lap-1' : 'lap-2'}`,
      unit: 'ms',
      range: [-3000, 5000],
      scope: 'each',
      declared: { value: known(0, 0), spread: 2000, from: { kind: 'neutral', note: `an offset: 0 on ${LAPS[lap]}` } },
      ...(lap === 'lap2' && { expected: { value: 0, spread: 800, source: 'research 21 §6: dry C3 −51 ms on lap 2 (22 stints); soft −2.1 s (a fresh-set peak); inters +776 ms' } }),
      levels: { round: false, session: true, between: true },
      teaches: ['practice', 'race'],
      conditions: [],
    }),
  ),
);

export const TYRE_WARMUP_NEUTRAL: NeutralValues = neutralWithTau(TYRE_WARMUP_ENTRIES, {
  'tyre-warmup.lap1': { value: 0, spread: 2000, note: 'an offset: 0' },
  'tyre-warmup.lap2': { value: 0, spread: 2000, note: 'an offset: 0' },
});
