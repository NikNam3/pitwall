// The zero points (design §6, math §6.1; Plan 1 F8), defined once: constraints that fix the frame values are learned
// in, never stored values or declared defaults. An exact mean only where values would otherwise be inseparable (the
// cars against the track base T, over a fixed, versioned reference set); a kind or one profile kept exactly; everywhere
// else the exact parent the values shrink toward (`asParentOf`), so they average about, not exactly, the zero point.
// Every estimator whose entries one concerns keeps it exactly (C86, M1's `checkEstimator`); a parent `{ zeroPoint }`
// names it by id.
import { TEAM_IDS, type ProfileId, type ReferenceSet, type ZeroPoint } from '@pitwall/domain';

/** The game's ten F1 teams of F1 25 (`TEAM_IDS`): every one races in every normal session, so Σ C_c rests on well-measured cars. */
export const F1_25_TEAMS: ReferenceSet = {
  kind: 'car',
  version: 'f1-25-teams',
  members: Object.values(TEAM_IDS).map((team): ProfileId => `car:${team}`),
};

export const ZERO_POINTS: readonly ZeroPoint[] = [
  {
    id: 'car-sum-0',
    key: 'car-pace.offset',
    value: 0,
    on: { meanOver: F1_25_TEAMS },
    note: 'Σ C_c = 0 over the ten teams of the game version (math §6.1): the car offsets and the track base T are otherwise inseparable; T is then the average car with an r_ref driver at AI difficulty 90 in the base state',
  },
  { id: 'tyre-c3-0', key: 'tyre-pace.freshOffset', value: 0, on: { profile: 'tyre:18' }, note: 'the actual compound C3 (game id 18) = 0: every fresh offset is against C3 (math §6.1)' },
  { id: 'slick-wet-1', key: 'wet-pace.slope', value: 1, on: { kind: 'slick' }, note: "the slick's wet slope = 1 by definition: the wetness scale is the ms a slick loses (math §0, §6.1)" },
  {
    id: 'ai-wear-1',
    key: 'wear-factors.driver',
    value: 1,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's wear factor shrinks toward 1 (the AI field, math §6.1), so the tyre factor means “for a typical AI driver”",
  },
  { id: 'ai-racecraft-0', key: 'race-interaction.racecraft', value: 0, on: { asParentOf: 'aiDriver' }, note: "an AI driver's racecraft shrinks toward 0 (the AI field, math §6.1)" },
  { id: 'track-wear-1', key: 'wear-factors.trackCorrection', value: 1, on: { asParentOf: 'track' }, note: "a track's overall wear correction shrinks toward 1 (math §4.2, §6.1)" },
  // run5 revision (R82, R84, R87; math §6.1's six new zero points (the stop odds one per key)): each a driver entry relative to the field, so the AI
  // field sits at the zero point and an AI driver's value shrinks toward it
  {
    id: 'ai-start-0',
    key: 'race-start.driverMs',
    value: 0,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's own start shrinks toward 0 (R82): the AI field's start is the track's lap-1 term at its slot (`driverMs` acts on lap 1 only)",
  },
  {
    id: 'ai-lap-noise-1',
    key: 'tyre-pace.driverLapNoiseFactor',
    value: 1,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's lap-noise factor against the field shrinks toward 1 (R84): the field entry tyre-pace.fieldLapNoiseMs is the AI field's",
  },
  {
    id: 'ai-wear-noise-1',
    key: 'wear-factors.driverLapNoiseFactor',
    value: 1,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's wear-noise factor against the field shrinks toward 1 (R84): the field entry wear-factors.fieldLapNoise is the AI field's",
  },
  {
    id: 'ai-burn-noise-1',
    key: 'fuel.driverBurnNoiseFactor',
    value: 1,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's burn-noise factor against the field shrinks toward 1 (R84): the field entry fuel.fieldBurnNoise is the AI field's",
  },
  {
    id: 'ai-stop-odds-1-0',
    key: 'pit-stop.driverLevelOdds.1',
    value: 0,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's log-odds of stop level 1 against level 3, relative to the track's, shrink toward 0 (R87): the AI field's odds are the track's",
  },
  {
    id: 'ai-stop-odds-2-0',
    key: 'pit-stop.driverLevelOdds.2',
    value: 0,
    on: { asParentOf: 'aiDriver' },
    note: "an AI driver's log-odds of stop level 2 against level 3, relative to the track's, shrink toward 0 (R87): the AI field's odds are the track's",
  },
];
