// The AI-difficulty bands of `race-interaction` (SP4.3a spec 5.4, 5.5, T4) and the config's default curve: the one rule
// the unit and the pass curve on the profiles (its slope, cap, wet and DRS factors) both use (C43).
import type { EstimateSource, PassCurve } from '@pitwall/domain';
import type { EngineView } from '@pitwall/engine/readers';
import { configOf as sectionConfigOf } from '../shared/config-of.ts';
import { RACE_INTERACTION_CONFIG, type RaceInteractionConfig } from './config.ts';

/** One band: the AI difficulties it covers, inclusive. */
export type DifficultyBand = { fromDifficulty: number; toDifficulty: number };

/** The bands of a well-formed spec, else `undefined`. */
function bandsOf(spec: unknown): DifficultyBand[] | undefined {
  if (typeof spec !== 'string') return undefined;
  const bands: DifficultyBand[] = [];
  for (const part of spec.split(',')) {
    const match = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(part);
    if (match === null) return undefined;
    bands.push({ fromDifficulty: Number(match[1]), toDifficulty: Number(match[2]) });
  }
  return bands;
}

/**
 * The bands of `difficultyBands` (`from-to` inclusive, comma-separated), in order. The spec can come from the user's
 * `config.json`, so a malformed one is an expected problem (C3): it gives the config's default bands (ruling R37).
 */
export function parseBands(spec: string): DifficultyBand[] {
  return bandsOf(spec) ?? bandsOf(RACE_INTERACTION_CONFIG.defaults.difficultyBands) ?? [];
}

/** The index of the band covering `difficulty`, else -1. */
export const bandIndexOf = (bands: readonly DifficultyBand[], difficulty: number): number =>
  bands.findIndex((b) => b.fromDifficulty <= difficulty && difficulty <= b.toDifficulty);

/** The effective config from a view's config record (C47). */
export const configOf = (config: EngineView['config']): RaceInteractionConfig => sectionConfigOf(RACE_INTERACTION_CONFIG, { config });

/** The config's default pass curve: every band's curve; the profiles' curve takes its fixed parts. */
export const defaultCurve = (config: RaceInteractionConfig): PassCurve => ({
  level: config.passLevel,
  slopePerMs: config.passSlopePerMs,
  cap: config.passCap,
  wetFactor: config.wetFactor,
  drsFactor: config.drsPassFactor,
});

/** The source of the config's default curve. */
export const DEFAULT_SOURCE: EstimateSource = {
  kind: 'default',
  note: 'race-interaction config (placeholder until the pooled fit)',
  sessionShare: 0,
  parts: 'default',
};
