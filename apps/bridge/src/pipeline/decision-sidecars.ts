// The priors and decisions sidecars of a recording (C59, C62a, C76; spec 3.3, 3.4). A live session writes the run's
// priors (`RunPriors`: the session-start snapshot and every picked one) as `<file>.priors.json`, at session start and
// again on each pick, and every decision the user committed, with the record index it was committed at, as
// `<file>.decisions.json`. A replay or reprocess feeds both back (`recordingDecisions`); a recording without them runs
// on no priors (`notApplicable`) and no decisions. A sidecar that cannot be read is treated as absent, with one warning.
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeUiAction } from '@pitwall/contracts/ui/decode';
import type { PriorsSnapshot, RunPriors } from '@pitwall/domain/calibration';
import type { CarKey } from '@pitwall/domain/ids';
import type { GivenDecision } from '@pitwall/domain/records';
import type { Logger } from '../log.ts';

/** A decision as the bridge hands it to the runner (C76): without the frame, which the decision recorder adds. */
export type { GivenDecision };

/**
 * One entry of the decisions sidecar: the decision and the record index it was committed at, the number of records of
 * the recording before it (C76): a replay hands it to the runner before that record, so it lands on the same frame.
 * An association decision of a human role also records its seat (team + race number) and when it was committed (C62c,
 * R27): the newest naming per seat starts a later session's association. Entries without them decode (C38).
 */
export type RecordedDecision = { recordIndex: number; decision: GivenDecision; seat?: CarKey; committedAt?: string };

/** What a recording's sidecars hold for a replay: the run's priors and its decisions in record order. */
export type RecordedRun = { priors: RunPriors; decisions: RecordedDecision[] };

/** Where a recording's priors sidecar lives. */
export const priorsSidecarPath = (recordingPath: string): string => `${recordingPath}.priors.json`;

/** Where a recording's decisions sidecar lives. */
export const decisionsSidecarPath = (recordingPath: string): string => `${recordingPath}.decisions.json`;

/** No snapshot: `view.priors` is `notApplicable`. */
export const noRunPriors = (): RunPriors => ({ start: null, snapshots: {} });

/** Writes a sidecar as indented JSON; throws on a write failure (the caller reports it as a session-file failure). */
export function writeSidecar(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** The recording's priors and decisions sidecars; a missing one is empty, one that fails to read or decode too, with a warning. */
export function recordingDecisions(recordingPath: string, log?: Logger): RecordedRun {
  const priors = readSidecar(priorsSidecarPath(recordingPath), decodeRunPriors, log) ?? noRunPriors();
  const decisions = readSidecar(decisionsSidecarPath(recordingPath), decodeDecisions, log) ?? [];
  return { priors, decisions };
}

/** The decoded sidecar at `path`; `undefined` without a file or when it fails (with a warning). */
export function readSidecar<T>(path: string, decode: (json: unknown) => T | undefined, log: Logger | undefined): T | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    log?.warn({ path, err: error }, 'sidecar not readable: ignored');
    return undefined;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    log?.warn({ path, err: error }, 'sidecar is no JSON: ignored');
    return undefined;
  }
  const decoded = decode(json);
  if (decoded === undefined) log?.warn({ path }, 'sidecar has an unexpected shape: ignored');
  return decoded;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';

const isKnownNumber = (value: unknown): boolean =>
  isObject(value) && (value['known'] === true ? typeof value['value'] === 'number' && typeof value['at'] === 'number' : value['known'] === false && isString(value['reason']));

const isSnapshot = (value: unknown, fingerprint: string): value is PriorsSnapshot =>
  isObject(value) &&
  value['fingerprint'] === fingerprint &&
  isString(value['setId']) &&
  isString(value['setName']) &&
  typeof value['sources'] === 'number' &&
  isObject(value['entries']) &&
  Object.values(value['entries']).every(isKnownNumber);

function decodeRunPriors(json: unknown): RunPriors | undefined {
  if (!isObject(json) || !isStringOrNull(json['start']) || !isObject(json['snapshots'])) return undefined;
  const snapshots = json['snapshots'];
  if (!Object.entries(snapshots).every(([fingerprint, snapshot]) => isSnapshot(snapshot, fingerprint))) return undefined;
  if (json['start'] !== null && snapshots[json['start']] === undefined) return undefined;
  return { start: json['start'], snapshots: snapshots as Record<string, PriorsSnapshot> };
}

function decodeDecision(json: unknown): RecordedDecision | undefined {
  if (!isObject(json) || !Number.isInteger(json['recordIndex']) || (json['recordIndex'] as number) < 0) return undefined;
  const decision = decodeGivenDecision(json['decision']);
  if (decision === undefined) return undefined;
  const recorded: RecordedDecision = { recordIndex: json['recordIndex'] as number, decision };
  // an association's seat and commit time (C62c, R27); absent in past sidecars, which decode as before (C38)
  if (json['seat'] !== undefined) {
    const seat = json['seat'];
    if (!isObject(seat) || !Number.isInteger(seat['teamId']) || !Number.isInteger(seat['raceNumber'])) return undefined;
    recorded.seat = { teamId: seat['teamId'] as number, raceNumber: seat['raceNumber'] as number };
  }
  if (json['committedAt'] !== undefined) {
    if (!isString(json['committedAt'])) return undefined;
    recorded.committedAt = json['committedAt'];
  }
  return recorded;
}

/**
 * A decision of the sidecar: `calibrationChosen`, a plan decision (`planCommitted` with its optional slot,
 * `planCleared`, `planSaved`, `planRemoved`), whose car, slot and policy follow the shape rules of the plan uiActions
 * (the contracts package's decoder, C73), `basisChosen`, whose basis follows the shape rule of `basis.choose`,
 * `snapshotChosen` (a fingerprint) or `association`, whose role and profile follow `profiles.association.set`'s.
 */
function decodeGivenDecision(decision: unknown): GivenDecision | undefined {
  if (!isObject(decision)) return undefined;
  switch (decision['kind']) {
    case 'calibrationChosen':
      return isStringOrNull(decision['setId']) && isStringOrNull(decision['snapshot'])
        ? { kind: 'calibrationChosen', setId: decision['setId'], snapshot: decision['snapshot'] }
        : undefined;
    case 'planCommitted': {
      const action = decodeUiAction({ kind: 'plan.commit', feedId: '', carId: decision['carId'], policy: decision['policy'] });
      if (action?.kind !== 'plan.commit') return undefined;
      if (decision['slot'] === undefined) return { kind: 'planCommitted', carId: action.carId, policy: action.policy };
      // the slot an activation names, by the shape rule of `plan.activate`
      const slotted = decodeUiAction({ kind: 'plan.activate', feedId: '', carId: decision['carId'], slot: decision['slot'] });
      return slotted?.kind === 'plan.activate' ? { kind: 'planCommitted', carId: action.carId, policy: action.policy, slot: slotted.slot } : undefined;
    }
    case 'planCleared': {
      const action = decodeUiAction({ kind: 'plan.clear', feedId: '', carId: decision['carId'] });
      return action?.kind === 'plan.clear' ? { kind: 'planCleared', carId: action.carId } : undefined;
    }
    case 'planSaved': {
      const action = decodeUiAction({ kind: 'plan.save', feedId: '', carId: decision['carId'], slot: decision['slot'], policy: decision['policy'] });
      return action?.kind === 'plan.save' ? { kind: 'planSaved', carId: action.carId, slot: action.slot, policy: action.policy } : undefined;
    }
    case 'planRemoved': {
      const action = decodeUiAction({ kind: 'plan.remove', feedId: '', carId: decision['carId'], slot: decision['slot'] });
      return action?.kind === 'plan.remove' ? { kind: 'planRemoved', carId: action.carId, slot: action.slot } : undefined;
    }
    case 'basisChosen': {
      // the basis by the shape rule of `basis.choose` (C62, C76): the sessions it names, never their data
      const action = decodeUiAction({ kind: 'basis.choose', feedId: '', basis: decision['basis'], plan: undefined });
      return action?.kind === 'basis.choose' ? { kind: 'basisChosen', basis: action.basis } : undefined;
    }
    case 'snapshotChosen':
      // the run snapshot's fingerprint (C62a, C76): a name, never the snapshot's data
      return isString(decision['snapshot']) ? { kind: 'snapshotChosen', snapshot: decision['snapshot'] } : undefined;
    case 'association': {
      // the role and the profile it names, or none (C62c), by the shape rule of `profiles.association.set`
      const action = decodeUiAction({ kind: 'profiles.association.set', feedId: '', role: decision['role'], profile: decision['profile'] });
      return action?.kind === 'profiles.association.set' ? { kind: 'association', role: action.role, profile: action.profile } : undefined;
    }
    default:
      return undefined;
  }
}

function decodeDecisions(json: unknown): RecordedDecision[] | undefined {
  if (!Array.isArray(json)) return undefined;
  const decisions: RecordedDecision[] = [];
  for (const item of json) {
    const decision = decodeDecision(item);
    if (decision === undefined) return undefined;
    decisions.push(decision);
  }
  return decisions;
}
