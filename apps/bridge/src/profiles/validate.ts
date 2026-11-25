// Validation (C3, C62a, C62c, C73): a profile file is checked against its id and the declared entries before the store
// uses it; a profile uiAction is checked before the store applies it, an invalid one answered with a reason and
// changing nothing. Sessions are checked by the shape of their `SessionRef` (a lookup in storage comes with Plan 2).
import type { ProfileAction } from '@pitwall/contracts';
import { isPerRaceLength, PROFILE_TYPES, profileKindOf, RACE_LENGTHS, type EntryDeclaration, type EntryKey, type Profile, type ProfileId, type ProfileKind, type ProfileRole } from '@pitwall/domain';
import { holds } from './defaults.ts';
import { typeOfId } from './files.ts';

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const UNKNOWN_REASONS = ['restricted', 'notReceived', 'notApplicable', 'realism', 'insufficientData'];
const SPREAD_KINDS = ['parameter', 'predictive'];

/** Whether `v` is a `SessionRef`: a non-empty session uid and weekend id. */
export const isSessionRef = (v: unknown): boolean => isRec(v) && isText(v['sessionUid']) && isText(v['weekendId']);

/** The entry `key` declares, if profile `id` holds it. */
const heldEntry = (entries: readonly EntryDeclaration[], id: ProfileId, key: string): EntryDeclaration | undefined =>
  entries.find((e) => e.key === key && holds(e, id));

/** Why `key` is no key of profile `id`, or `undefined` when it is. */
const keyProblem = (entries: readonly EntryDeclaration[], id: ProfileId, key: string): string | undefined => {
  if (!entries.some((e) => e.key === key)) return `no entry ${key}`;
  return heldEntry(entries, id, key) === undefined ? `${id} does not hold ${key}` : undefined;
};

/**
 * The keys an override on `key` of profile `id` sets or clears (Q6 A, Q7; R68): for the shared key of a per-setting
 * entry (`isPerRaceLength`) the key and every copy `<key>#<rl>` the profile holds; for any other key (a copy included)
 * the key alone.
 */
export const overrideKeys = (entries: readonly EntryDeclaration[], id: ProfileId, key: EntryKey): EntryKey[] => {
  const entry = heldEntry(entries, id, key);
  if (entry === undefined || !isPerRaceLength(entry)) return [key];
  return [key, ...RACE_LENGTHS.map((rl): EntryKey => `${key}#${rl}`).filter((k) => heldEntry(entries, id, k) !== undefined)];
};

const inRange = (entry: EntryDeclaration, v: number): boolean => v >= entry.range[0] && v <= entry.range[1];

function checkValue(json: unknown, path: string, entry: EntryDeclaration, errors: string[]): void {
  if (!isRec(json)) return void errors.push(`${path}: not an object`);
  const value = json['value'];
  if (!isRec(value)) errors.push(`${path}.value: not a Known`);
  else if (value['known'] === true) {
    if (!isNum(value['value'])) errors.push(`${path}.value.value: not a number`);
    else if (!inRange(entry, value['value'])) errors.push(`${path}.value.value: ${value['value']} outside [${entry.range[0]}, ${entry.range[1]}]`);
    if (!isNum(value['at'])) errors.push(`${path}.value.at: not a number`);
  } else if (value['known'] === false) {
    if (typeof value['reason'] !== 'string' || !UNKNOWN_REASONS.includes(value['reason'])) errors.push(`${path}.value.reason: not an unknown reason`);
  } else errors.push(`${path}.value.known: not a boolean`);
  for (const k of ['total', 'own', 'df']) {
    const v = json[k];
    if (!isNum(v) || v < 0) errors.push(`${path}.${k}: not a number ≥ 0`);
  }
  if (typeof json['spreadKind'] !== 'string' || !SPREAD_KINDS.includes(json['spreadKind'])) errors.push(`${path}.spreadKind: not parameter or predictive`);
  const sensitivities = json['sensitivities'];
  if (!isByValueRef(sensitivities, isNum)) errors.push(`${path}.sensitivities: not a record of numbers by value (profile|key)`);
  const block = json['block'];
  if (block !== undefined && !(isRec(block) && typeof block['id'] === 'string' && isByValueRef(block['covariance'], isNum))) {
    errors.push(`${path}.block: not a block`);
  }
  checkSource(json['source'], `${path}.source`, errors);
  if (typeof json['stale'] !== 'boolean') errors.push(`${path}.stale: not a boolean`);
}

/** A record keyed by `ValueRef` (`<profile>|<key>`, math §8.1) whose every value passes `isValue`. */
const isByValueRef = (json: unknown, isValue: (v: unknown) => boolean): boolean =>
  isRec(json) && Object.entries(json).every(([ref, v]) => /^[^|]+\|[^|]+$/.test(ref) && isValue(v));

function checkSource(json: unknown, path: string, errors: string[]): void {
  if (!isRec(json)) return void errors.push(`${path}: not an object`);
  switch (json['kind']) {
    case 'declared':
      if (typeof json['from'] !== 'string') errors.push(`${path}.from: not a string`);
      return;
    case 'override':
      if (typeof json['note'] !== 'string') errors.push(`${path}.note: not a string`);
      return;
    case 'learned': {
      const sessions = json['sessions'];
      if (!Array.isArray(sessions) || !sessions.every((s) => isRec(s) && isSessionRef(s['ref']) && typeof s['stats'] === 'string')) {
        errors.push(`${path}.sessions: not a list of sessions with their statistics' fingerprints`);
      }
      if (!isByValueRef(json['used'], (v) => typeof v === 'string')) errors.push(`${path}.used: not a record of fingerprints by value (profile|key)`);
      const hyper = json['hyper'];
      if (!(isRec(hyper) && isNum(hyper['halfLifeAiDays']) && isNum(hyper['halfLifeHumanDays']) && isNum(hyper['nu']))) errors.push(`${path}.hyper: not the pipeline's hyperparameters`);
      if (json['noData'] !== undefined && json['noData'] !== true) errors.push(`${path}.noData: not true`);
      if (typeof json['against'] !== 'string') errors.push(`${path}.against: not a string`);
      if (json['gameVersion'] !== null && typeof json['gameVersion'] !== 'string') errors.push(`${path}.gameVersion: not a string or null`);
      if (!isNum(json['estimatorVersion'])) errors.push(`${path}.estimatorVersion: not a number`);
      if (typeof json['learnedAt'] !== 'string') errors.push(`${path}.learnedAt: not a string`);
      return;
    }
    default:
      errors.push(`${path}.kind: not declared, learned or override`);
  }
}

function checkOverride(json: unknown, path: string, entry: EntryDeclaration, errors: string[]): void {
  if (!isRec(json)) return void errors.push(`${path}: not an object`);
  const { value, total, note } = json;
  if (value !== undefined && !(isNum(value) && inRange(entry, value))) errors.push(`${path}.value: not a number in [${entry.range[0]}, ${entry.range[1]}]`);
  if (total !== undefined && !(isNum(total) && total >= 0)) errors.push(`${path}.total: not a number ≥ 0`);
  if (value === undefined && total === undefined) errors.push(`${path}: overrides neither value nor total`);
  if (typeof note !== 'string') errors.push(`${path}.note: not a string`);
}

/**
 * A profile file read from disk, checked against its id and the declared entries (C3, C73): well-formed `Profile`,
 * its id the file's, every learned value and override of a key the profile holds, every known value within the
 * entry's range.
 */
export function validateProfileFile(
  json: unknown, id: ProfileId, entries: readonly EntryDeclaration[],
): { ok: true; profile: Profile } | { ok: false; errors: string[] } {
  if (!isRec(json)) return { ok: false, errors: ['$: not an object'] };
  const errors: string[] = [];
  if (json['id'] !== id) errors.push(`id: ${JSON.stringify(json['id'])}, expected ${id}`);
  if (json['type'] !== typeOfId(id) || !(PROFILE_TYPES as readonly unknown[]).includes(json['type'])) errors.push(`type: ${JSON.stringify(json['type'])}, expected ${typeOfId(id)}`);
  if (typeof json['name'] !== 'string') errors.push('name: not a string');
  if (json['createdBy'] !== 'pitwall' && json['createdBy'] !== 'user') errors.push('createdBy: not pitwall or user');
  const values = json['values'];
  if (!isRec(values)) errors.push('values: not an object');
  else {
    for (const [key, value] of Object.entries(values)) {
      const problem = keyProblem(entries, id, key);
      const entry = heldEntry(entries, id, key);
      if (problem !== undefined || entry === undefined) errors.push(`values.${key}: ${problem ?? 'not held'}`);
      else checkValue(value, `values.${key}`, entry, errors);
    }
  }
  const overrides = json['overrides'];
  if (!isRec(overrides)) errors.push('overrides: not an object');
  else {
    for (const [key, override] of Object.entries(overrides)) {
      const problem = keyProblem(entries, id, key);
      const entry = heldEntry(entries, id, key);
      if (problem !== undefined || entry === undefined) errors.push(`overrides.${key}: ${problem ?? 'not held'}`);
      else checkOverride(override, `overrides.${key}`, entry, errors);
    }
  }
  const excluded = json['excluded'];
  if (!Array.isArray(excluded)) errors.push('excluded: not an array');
  else excluded.forEach((s, i) => {
    if (!isSessionRef(s)) errors.push(`excluded[${i}]: not a session (session uid and weekend id)`);
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, profile: json as Profile };
}

/** The slug a person's name gives (`DR` → `dr`, `Asymetrisch` → `asymetrisch`); `''` when nothing usable is left. */
export const slugOf = (name: string): string =>
  name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** What the store tells the check: whether a profile exists and whether its file is broken. */
export type ActionContext = { entries: readonly EntryDeclaration[]; exists: (id: ProfileId) => boolean; broken: (id: ProfileId) => boolean };

/** The kinds of profile a role may name; `nullable`: whether it may name none (C62c). */
const ROLE_KINDS: Readonly<Record<ProfileRole['kind'], { kinds: readonly ProfileKind[]; nullable: boolean }>> = {
  track: { kinds: ['track'], nullable: false },
  car: { kinds: ['car'], nullable: true },
  tyre: { kinds: ['slick', 'inter', 'wet'], nullable: false },
  aiDriver: { kinds: ['aiDriver'], nullable: true },
  humanDriver: { kinds: ['person'], nullable: true },
};

const isCarSlot = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function roleProblem(role: unknown, profile: unknown, ctx: ActionContext): string | undefined {
  if (!isRec(role) || typeof role['kind'] !== 'string' || !Object.hasOwn(ROLE_KINDS, role['kind'])) return 'not a profile role';
  const kind = role['kind'] as ProfileRole['kind'];
  if ((kind === 'car' || kind === 'aiDriver' || kind === 'humanDriver') && !isCarSlot(role['car'])) return `${kind} role: not a car slot`;
  if (kind === 'tyre' && !(typeof role['compound'] === 'number' && Number.isInteger(role['compound']) && role['compound'] >= 0)) return 'tyre role: not a compound';
  const rule = ROLE_KINDS[kind];
  if (profile === null) return rule.nullable ? undefined : `a ${kind} role names one profile`;
  if (typeof profile !== 'string' || !ctx.exists(profile)) return `no profile ${String(profile)}`;
  return rule.kinds.includes(profileKindOf(profile)) ? undefined : `${profile} cannot fill a ${kind} role`;
}

/**
 * Checks a profile uiAction against the store's profiles and the declared entries (C73): `undefined` when it is valid,
 * else the reason it is rejected.
 */
export function actionProblem(action: ProfileAction, ctx: ActionContext): string | undefined {
  const profileProblem = (id: unknown): string | undefined => {
    if (typeof id !== 'string' || !ctx.exists(id)) return `no profile ${String(id)}`;
    return ctx.broken(id) ? `the file of ${id} is broken: fix it by hand first` : undefined;
  };
  switch (action.kind) {
    case 'profiles.person.create':
      return typeof action.name === 'string' && slugOf(action.name) !== '' ? undefined : 'a person needs a name with a letter or digit';
    case 'profiles.override.set': {
      const problem = profileProblem(action.profile) ?? keyProblem(ctx.entries, action.profile, action.key);
      if (problem !== undefined) return problem;
      const entry = heldEntry(ctx.entries, action.profile, action.key);
      if (entry === undefined) return `${action.profile} does not hold ${action.key}`;
      if (action.value === undefined && action.total === undefined) return 'an override needs a value or a total spread';
      if (action.value !== undefined && !(isNum(action.value) && inRange(entry, action.value))) return `${action.key}: value outside [${entry.range[0]}, ${entry.range[1]}]`;
      if (action.total !== undefined && !(isNum(action.total) && action.total >= 0)) return `${action.key}: total spread not a number ≥ 0`;
      return typeof action.note === 'string' ? undefined : 'an override needs a note';
    }
    case 'profiles.override.clear':
      return profileProblem(action.profile) ?? keyProblem(ctx.entries, action.profile, action.key);
    case 'profiles.exclude':
    case 'profiles.include':
      return profileProblem(action.profile) ?? (isSessionRef(action.session) ? undefined : 'not a session (session uid and weekend id)');
    case 'profiles.learn.preview': {
      // one run fits every profile (R33, R37): sessions and the pipeline's hyperparameters, no profile list
      const { sessions } = action;
      if (!Array.isArray(sessions) || sessions.length === 0) return 'a preview needs sessions';
      return sessions.every(isSessionRef) ? undefined : 'not a session (session uid and weekend id)';
    }
    case 'profiles.learn.save':
      return isText(action.preview) ? undefined : 'no preview named';
    case 'profiles.association.set':
      return isText(action.feedId) ? roleProblem(action.role, action.profile, ctx) : 'no feed named';
    case 'profiles.association.correct':
      return isSessionRef(action.session) ? roleProblem(action.role, action.profile, ctx) : 'not a session (session uid and weekend id)';
    default:
      return `not a profile action: ${(action as { kind: string }).kind}`;
  }
}
