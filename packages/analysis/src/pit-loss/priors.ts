// The prior `pit-loss`'s blend uses (spec 4.3): per condition the track file's default (`pitLossFallback`), and the
// in-lap share's prior (`inLapSharePrior`). The blend's priors entries (`pitLoss.ms.<condition>`, `definePriors`) went
// with the simulator switch (Task F; C43: a stop's cost is `stop-cost`'s); the blend itself, its `lossMs` and in-lap
// share stay until Task Y (ruling Q3 b), read by `forecast-field` until then.
import { known, unknown, type EstimateSource, type Known, type PitCondition } from '@pitwall/domain';
import type { FallbackCtx } from '@pitwall/engine/readers';

/** The conditions a stop is made under: its record's flag. */
export const PIT_CONDITIONS = ['green', 'vsc', 'sc'] as const satisfies readonly PitCondition[];

/** The source of an estimate that has neither a prior nor a counted stop: its value is unknown. */
const NO_ESTIMATE: EstimateSource = { kind: 'default', note: 'no track default', sessionShare: 0, parts: 'no stops' };

/**
 * The loss of `condition` the blend uses as its prior, with its source: the track file's default (its note the file's),
 * else unknown (`NO_ESTIMATE`).
 */
export const pitLossFallback =
  (condition: PitCondition) =>
  (ctx: FallbackCtx): { value: Known<number>; source: EstimateSource } => {
    const fileDefault = ctx.track.known ? ctx.track.value.defaults.pitLossMs[condition] : undefined;
    if (fileDefault?.known !== true) return { value: unknown('insufficientData'), source: NO_ESTIMATE };
    return {
      value: known(fileDefault.value.value, fileDefault.at),
      source: { kind: 'default', note: fileDefault.value.source, sessionShare: 0, parts: 'track default' },
    };
  };

/**
 * The prior of the in-lap's share of a stop's loss (SP4.3b Task 26, spec F2; C62b): the track file's
 * `defaults.pitLossInLapShare` where known, else the config's `inLapShare` `configShare` (C47). The same in every
 * condition; `pit-loss` blends it with the session's stops and `forecast-field` stands in with it without an estimate.
 */
export const inLapSharePrior = (track: FallbackCtx['track'], configShare: number): number => {
  // a file loaded without validation may lack the field: read it as unknown
  const fileShare = track.known ? track.value.defaults.pitLossInLapShare : undefined;
  return fileShare?.known === true ? fileShare.value.value : configShare;
};
