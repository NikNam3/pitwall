// Shared by the profile and estimator tests (C62a, C62c; race-model M1): profile values, run snapshots and the decisions
// that pick a snapshot or change a role's profile.
import { carId, known, unknown, type Association, type GivenDecision, type ProfileId, type ProfileRole, type ProfileValue, type RunSnapshot, type RunSnapshots } from '@pitwall/domain';

/** A declared profile value `value ± total` (own spread `own`, default `total`), with no sensitivities. */
export const pv = (value: number | null, total: number, own = total, extra: Partial<ProfileValue> = {}): ProfileValue => ({
  value: value === null ? unknown('notApplicable') : known(value, 0),
  total,
  own,
  df: 0,
  spreadKind: 'parameter',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
  ...extra,
});

/** Every population profile (C62a): the four types' and driver defaults. */
export const POPULATIONS: readonly ProfileId[] = ['track:population', 'car:population', 'tyre:population', 'driver:ai-population', 'driver:defaults'];

/**
 * The start association of the snapshots below: track 3, cars 0 and 1 (teams 0 and 1), compound 16, AI drivers 5 and 6,
 * car 1's human frames driven by person `alex`, car 0's unassigned.
 */
export const START: Association = {
  track: 'track:3',
  car: ['car:0', 'car:1'],
  tyre: { 16: 'tyre:16' },
  aiDriver: ['driver:ai:5', 'driver:ai:6'],
  humanDriver: [null, 'driver:person:alex'],
};

/**
 * Every profile the snapshots hold: those `START` names, the populations, and two no role names at the start (AI driver
 * 77, person `sam`). Each holds one entry `probe.entry`; its value tells the snapshot (`base` + the profile's index).
 */
export const HELD: readonly ProfileId[] = ['track:3', 'car:0', 'car:1', 'tyre:16', 'driver:ai:5', 'driver:ai:6', 'driver:person:alex', 'driver:ai:77', 'driver:person:sam', ...POPULATIONS];

/** A run snapshot `fingerprint` over `HELD`, its values numbered from `base`. */
export const runSnapshot = (fingerprint: string, base: number, start: Association = START): RunSnapshot => ({
  fingerprint,
  start,
  values: Object.fromEntries(HELD.map((id, i) => [id, { 'probe.entry': pv(base + i, 0.1) }])),
});

export const SNAP_A = runSnapshot('A', 100);
export const SNAP_B = runSnapshot('B', 200);

/** The run's snapshots (C62a): the session started on `start` (no record index: `startAt` null, contract change 5); A and B by fingerprint. */
export const runSnapshots = (start: string): RunSnapshots => ({ start, startAt: null, snapshots: { A: SNAP_A, B: SNAP_B } });

/** `snapshotChosen` of `fingerprint` (C62a, C76). */
export const chooseSnapshot = (fingerprint: string): GivenDecision => ({ kind: 'snapshotChosen', snapshot: fingerprint });

/** `association`: `role` names `profile` (or none) from its frame on (C62c, C76). */
export const associate = (role: ProfileRole, profile: ProfileId | null): GivenDecision => ({ kind: 'association', role, profile });

/** Car 1's AI frames driven by AI driver 77 instead of 6. */
export const AI_77 = associate({ kind: 'aiDriver', car: carId(1) }, 'driver:ai:77');

/** Car 0's human frames driven by person `sam` instead of none. */
export const SAM = associate({ kind: 'humanDriver', car: carId(0) }, 'driver:person:sam');

/** Car 1's human frames unassigned instead of person `alex`. */
export const UNASSIGN_ALEX = associate({ kind: 'humanDriver', car: carId(1) }, null);
