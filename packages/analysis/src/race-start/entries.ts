// `race-start`'s entries (race model run5 revision §2.1, R82): the standing start's extra time on race laps 1 and 2. Lap 1
// grows with the grid slot (the game times lap 1 from lights out for every car): `lap1Ms + gridSlopeMs · (slot − 1)`,
// plus the driver role's own start `driverMs` (lap 1 only); lap 2 `lap2Ms`. Keys:
// `docs/superpowers/specs/2026-11-22-race-model-entry-keys.md` ("Added by the run5 revision").
import { known, type EntryDeclaration } from '@pitwall/domain';
import { neutralWithTau, withTau } from '../shared/entries/tau.ts';
import type { NeutralValues } from '../shared/entries/neutral.ts';

const OWNER = 'race-start';

/** A track's extra time on one of the start's laps (kind 1, the field's level). */
const trackLap = (key: string, estimator: string, range: readonly [number, number], note: string): EntryDeclaration => ({
  key,
  type: 'track',
  owner: OWNER,
  estimator,
  unit: 'ms',
  range,
  scope: 'each',
  declared: { value: known(1500, 0), spread: 3000, from: { kind: 'research', note } },
  kind: 1,
  between: true,
  teaches: ['race'],
  conditions: [],
});

export const RACE_START_ENTRIES: readonly EntryDeclaration[] = withTau([
  trackLap('race-start.lap1Ms', 'race-start.lap1', [-3000, 15000], 'research 28 §5 (the run5 closure): the model 1.4–3.1 s per lap too optimistic over race laps 1–2 on every track; expected none known yet'),
  {
    key: 'race-start.gridSlopeMs',
    type: 'track',
    owner: OWNER,
    estimator: 'race-start.lap1',
    unit: 'msPerSlot',
    range: [0, 1500],
    scope: 'population',
    holder: 'track:population',
    declared: { value: known(384, 0), spread: 200, from: { kind: 'research', note: 'research 28 §3: lap 1 grows about 384 ± 23 ms per grid slot net of pace (220 cars, 12 races)' } },
    expected: { value: 384, source: 'research 28 §3 (220 cars, 12 races)' },
    kind: 2,
    in: 'race-start.lap1Ms',
    between: false,
    teaches: ['race'],
    conditions: [],
  },
  trackLap('race-start.lap2Ms', 'race-start.lap2', [-3000, 10000], 'as race-start.lap1Ms: research 28 §5, the run5 closure’s start windows; expected none known yet'),
  {
    key: 'race-start.driverMs',
    type: 'driver',
    owner: OWNER,
    estimator: 'race-start.driver',
    unit: 'ms',
    range: [-5000, 5000],
    scope: 'each',
    frames: 'both',
    declared: { value: known(0, 0), spread: 2500, from: { kind: 'neutral', note: "an offset: 0 (a driver role's own start against the field's lap 1 at its slot), ± the range / 4" } },
    kind: 1,
    between: true,
    teaches: ['race'],
    conditions: [],
  },
]);

/** The neutral starts (entry keys "Neutral starts"): offsets and slopes 0, each spread the range / 4; `driverMs`, a neutral default, its own. */
export const RACE_START_NEUTRAL: NeutralValues = neutralWithTau(RACE_START_ENTRIES, {
  'race-start.lap1Ms': { value: 0, spread: 4500, note: 'an offset: 0' },
  'race-start.gridSlopeMs': { value: 0, spread: 375, note: 'a slope: 0' },
  'race-start.lap2Ms': { value: 0, spread: 3250, note: 'an offset: 0' },
  'race-start.driverMs': { value: 0, spread: 2500, note: 'a neutral default is its own neutral start: an offset, 0' },
});
