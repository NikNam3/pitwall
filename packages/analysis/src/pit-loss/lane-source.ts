// The source of a stop's loss (simulator switch Task F; review A15; ruling Q2, Q4 a; C43): the track's lane value of the
// condition (`pit-loss.laneMs.<condition>`), as its refined output (`pit-loss-refined`) holds it: its resolution
// (declared, learned or overridden: the value's `ValueSource`), and the share of the information this race's stops
// gave it, `1 − total_refined² / total_snapshot²` against the run snapshot's value, clamped to [0, 1] (0 when nothing
// moved it). The one owner every reader of a stop's loss takes its badge from (rejoin, crossover, strategy-overview,
// pit-losses).
import type { EntryKey, EstimateSource, Known, PitCondition, ProfileId, ProfileValue, RaceLength } from '@pitwall/domain';
import { profileFor, type DeepReadonly, type Dependency, type EngineView } from '@pitwall/engine/readers';
import { PIT_LOSS_REFINED, type PitLossRefined } from './refined.ts';

/** What `laneSourceOf` reads (C41): the refined lane values, the run snapshot (`profiles`, with `decisions`), the setting. */
export const laneSourceReads: Dependency[] = [{ calculator: PIT_LOSS_REFINED }, 'decisions', 'session'];

/** The source without a profile value: no run snapshot or no refined lane value yet (its loss is then unknown, C3). */
const NO_PROFILE: EstimateSource = { kind: 'default', note: 'no profile value', sessionShare: 0, parts: 'no profile value' };

/** A held value of `key` at the setting `rl`: its `<key>#<rl>` copy where held, else the pooled key (R68). */
function heldAt(values: DeepReadonly<Record<EntryKey, ProfileValue>> | undefined, key: EntryKey, rl: RaceLength | 'unknown'): DeepReadonly<ProfileValue> | undefined {
  if (values === undefined) return undefined;
  const at = `${key}#${rl}`;
  if (rl !== 'unknown' && Object.hasOwn(values, at)) return values[at];
  return Object.hasOwn(values, key) ? values[key] : undefined;
}

/** The share of the information this race gave a value: `1 − refined² / snapshot²` of their total spreads, in [0, 1] (ruling Q2). */
const sessionShareOf = (refined: number, snapshot: number | undefined): number => {
  if (snapshot === undefined || !(snapshot > 0)) return 0;
  const share = 1 - (refined * refined) / (snapshot * snapshot);
  return Math.min(1, Math.max(0, share));
};

/** What a resolution rests on, for the badge's hover. */
const partsOf = (v: DeepReadonly<ProfileValue>, share: number): string => {
  const s = v.source;
  const base = s.kind === 'declared' ? `declared (${s.from})` : s.kind === 'override' ? `override (${s.note})` : 'learned';
  return share > 0 ? `${base} + this race (${Math.round(share * 100)} %)` : base;
};

/**
 * The source of the stop's loss under `condition`: the track's refined lane value's resolution in the `profile` variant
 * (review A15), with the share this race moved it (ruling Q2); `NO_PROFILE` without a run snapshot or a refined value.
 */
export function laneSourceOf(view: DeepReadonly<EngineView>, condition: PitCondition): EstimateSource {
  const profiles = view.profiles;
  if (!profiles.known) return NO_PROFILE;
  const track: ProfileId | null = profileFor(profiles.value, { kind: 'track' });
  const refined = view.outputs.get(PIT_LOSS_REFINED) as Known<DeepReadonly<PitLossRefined>> | undefined;
  if (track === null || refined === undefined || !refined.known) return NO_PROFILE;
  const key: EntryKey = `pit-loss.laneMs.${condition}`;
  const rl = view.live.session.settings.raceLength;
  const value = heldAt(refined.value.byProfile[track], key, rl);
  if (value === undefined) return NO_PROFILE;
  const snapshot = heldAt(profiles.value.values[track], key, rl);
  const share = sessionShareOf(value.total, snapshot?.total);
  return { kind: 'profile', value: value.source.kind, sessionShare: share, parts: partsOf(value, share) };
}
