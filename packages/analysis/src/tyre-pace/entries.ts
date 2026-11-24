// `tyre-pace`'s entries (race model, Plan 1 F8; estimator task E3): an actual compound's fresh-set pace offset against
// C3 and its pace loss per % of wear. Keys: `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`.
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

export const TYRE_PACE_ENTRIES: readonly EntryDeclaration[] = withTau([
  {
    key: 'tyre-pace.freshOffset',
    type: 'tyre',
    owner: 'tyre-pace',
    estimator: 'tyre-pace.fresh-offset',
    unit: 'pctLap',
    range: [-0.1, 0.2],
    scope: 'each',
    declared: {
      value: known(0, 0),
      spread: 0.075,
      from: { kind: 'neutral', note: "an offset: 0 (C3 = 0 is the zero point tyre-c3-0); the spread spans the slicks, the inter and the wet (research 22 §5: soft −0.4 to −0.8 s, hard +0.4 to +1.7 s, inter +4.2 to +4.9 s, wet +6.7 to +7.5 s)" },
    },
    expected: { value: 0, spread: 0.01, source: 'the slick family about C3; per compound research 22 §5 (the game’s lapDeltaTime between fresh sets), inter +3.7 %, wet +8.5 % (math §7.1, research 19)' },
    // kind 3: the game's `lapDeltaTime` between new sets (math §3.2)
    kind: 3,
    between: true,
    teaches: ['practice', 'qualifying', 'race'],
    conditions: [],
  },
  {
    key: 'tyre-pace.lossPerPct',
    type: 'tyre',
    owner: 'tyre-pace',
    estimator: 'tyre-pace.loss-per-pct',
    unit: 'msPerPct',
    range: [0, 200],
    scope: 'each',
    declared: {
      value: known(45, 0),
      spread: 40,
      from: { kind: 'research', note: "research 22 §6: the game's pace loss per % of wear, a fitted set against a new one of its compound: C4 66–84, C3 50–65, C2 31–41, C1 17–26, inter 10–12 ms/%; the spread covers the compounds" },
    },
    expected: { value: 45, spread: 25, source: 'research 22 §6 (slick family; per compound C1 17–26 … C4 66–84, inter 10–12 ms/%)' },
    // kind 3: the game's `lapDeltaTime` of a used set against its wear % (math §3.2)
    kind: 3,
    between: true,
    teaches: ['practice', 'race'],
    conditions: ['raceLength'],
  },
]);

export const TYRE_PACE_NEUTRAL: NeutralValues = neutralWithTau(TYRE_PACE_ENTRIES, {
  'tyre-pace.freshOffset': { value: 0, spread: 0.075, note: 'an offset: 0' },
  'tyre-pace.lossPerPct': { value: 0, spread: 50, note: 'a slope: 0' },
});
