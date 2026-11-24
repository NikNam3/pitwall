// Structural validation of UI state (spec 7.2). Input is untrusted: decoders return `undefined`, never throw,
// and rebuild values from the known fields only. Widget names and option values are the UI's business.
import type { NoiseCompound } from '@pitwall/domain/analyses/driver-noise';
import type { EnteredSample, RaceConditions, RoundRace, SessionBasis, SessionRef } from '@pitwall/domain/basis';
import type { CalibrationSource } from '@pitwall/domain/calibration';
import type { StoredSessionRef } from '@pitwall/domain/drivers';
import type { CarId, FeedId, SessionUid } from '@pitwall/domain/ids';
import type { InsightCategory } from '@pitwall/domain/insight';
import { PLAN_SLOTS, type Slot } from '@pitwall/domain/plan-slots';
import { NOISE_COMPOUNDS, type Policy } from '@pitwall/domain/policy';
import type { LearnHyper, ProfileRole } from '@pitwall/domain/profile-refs';
import type { CarRef, Geometry, LinkGroup, PanelSpec, TimeWindow, UiAction, Workbook, WorkbookWindow } from './types.ts';

type Json = Record<string, unknown>;

/** Every category, checked against the type: a category added to `InsightCategory` fails to compile until it is here. */
const CATEGORY_SET: Record<InsightCategory, true> = { strategy: true, tyres: true, energy: true, car: true, damage: true, race: true, feed: true, system: true };
const CATEGORIES: readonly string[] = Object.keys(CATEGORY_SET);

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Maps every item or gives `undefined` when one item is invalid. */
const mapAll = <R>(items: unknown, decode: (item: unknown) => R | undefined): R[] | undefined => {
  if (!Array.isArray(items)) return undefined;
  const out: R[] = [];
  for (const item of items) {
    const decoded = decode(item);
    if (decoded === undefined) return undefined;
    out.push(decoded);
  }
  return out;
};

const decodeGeometry = (raw: unknown): Geometry | undefined => {
  if (!isObject(raw) || !isNumber(raw.screen) || !isNumber(raw.x) || !isNumber(raw.y) || !isNumber(raw.width) || !isNumber(raw.height)) return undefined;
  return { screen: raw.screen, x: raw.x, y: raw.y, width: raw.width, height: raw.height };
};

const decodePanel = (raw: unknown): PanelSpec | undefined => {
  if (!isObject(raw) || !isString(raw.widget) || !isObject(raw.options) || !isNumber(raw.linkGroup)) return undefined;
  return { widget: raw.widget, options: raw.options, linkGroup: raw.linkGroup };
};

/** A window of a workbook; `layout` is kept as is. */
export const decodeWorkbookWindow = (raw: unknown): WorkbookWindow | undefined => {
  if (!isObject(raw) || !isString(raw.id) || raw.id === '' || !('layout' in raw) || !isObject(raw.panels)) return undefined;
  // No prototype, so a panel named `__proto__` is an ordinary key and is not dropped.
  const panels: Record<string, PanelSpec> = Object.create(null) as Record<string, PanelSpec>;
  for (const [key, value] of Object.entries(raw.panels)) {
    const panel = decodePanel(value);
    if (panel === undefined) return undefined;
    panels[key] = panel;
  }
  const window: WorkbookWindow = { id: raw.id, layout: raw.layout, panels };
  if (raw.geometry !== undefined) {
    const geometry = decodeGeometry(raw.geometry);
    if (geometry === undefined) return undefined;
    window.geometry = geometry;
  }
  if (raw.fontPx !== undefined) {
    if (!isNumber(raw.fontPx)) return undefined;
    window.fontPx = raw.fontPx;
  }
  return window;
};

export const decodeWorkbook = (raw: unknown): Workbook | undefined => {
  if (!isObject(raw) || !isString(raw.name)) return undefined;
  const windows = mapAll(raw.windows, decodeWorkbookWindow);
  return windows === undefined ? undefined : { name: raw.name, windows };
};

const decodeCarRef = (raw: unknown): CarRef | undefined =>
  raw === 'player' || raw === 'teammate' ? raw : isNumber(raw) ? (raw as CarId) : undefined;

const decodeTimeWindow = (raw: unknown): TimeWindow | undefined => {
  if (!isObject(raw)) return undefined;
  if (raw.kind === 'live') return { kind: 'live' };
  if (raw.kind === 'lap') return isNumber(raw.lap) ? { kind: 'lap', lap: raw.lap } : undefined;
  if (raw.kind === 'range') return isNumber(raw.from) && isNumber(raw.to) ? { kind: 'range', from: raw.from, to: raw.to } : undefined;
  return undefined;
};

export const decodeLinkGroup = (raw: unknown): LinkGroup | undefined => {
  if (!isObject(raw) || !isNumber(raw.id)) return undefined;
  const primary = decodeCarRef(raw.primary);
  const compare = mapAll(raw.compare, decodeCarRef);
  const window = decodeTimeWindow(raw.window);
  if (primary === undefined || compare === undefined || window === undefined) return undefined;
  const group: LinkGroup = { id: raw.id, primary, compare, window };
  if (raw.feedId === undefined) return group;
  return isString(raw.feedId) ? { ...group, feedId: raw.feedId as FeedId } : undefined;
};

export const decodeUiAction = (raw: unknown): UiAction | undefined => {
  if (!isObject(raw)) return undefined;
  switch (raw.kind) {
    case 'workbook.open':
    case 'workbook.saveAs':
    case 'workbook.reset':
      return isString(raw.name) ? { kind: raw.kind, name: raw.name } : undefined;
    case 'workbook.updateWindow': {
      const window = decodeWorkbookWindow(raw.window);
      return window === undefined ? undefined : { kind: raw.kind, window };
    }
    case 'linkGroup.set': {
      const group = decodeLinkGroup(raw.group);
      return group === undefined ? undefined : { kind: raw.kind, group };
    }
    case 'alert.ack':
      return isString(raw.key) ? { kind: raw.kind, key: raw.key } : undefined;
    case 'alert.ackAll': {
      const keys = mapAll(raw.keys, (key) => (isString(key) ? key : undefined));
      return keys === undefined ? undefined : { kind: raw.kind, keys };
    }
    case 'alertGroup.mute':
      return isString(raw.category) && CATEGORIES.includes(raw.category) && typeof raw.muted === 'boolean'
        ? { kind: raw.kind, category: raw.category as InsightCategory, muted: raw.muted }
        : undefined;
    case 'realism.set':
      return typeof raw.enabled === 'boolean' ? { kind: raw.kind, enabled: raw.enabled } : undefined;
    case 'calibration.set.create':
      return isInteger(raw.trackId) && isString(raw.name) ? { kind: raw.kind, trackId: raw.trackId, name: raw.name } : undefined;
    case 'calibration.set.copy':
    case 'calibration.set.rename':
      return isSetRef(raw) && isString(raw.name) ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId, name: raw.name } : undefined;
    case 'calibration.set.delete':
      return isSetRef(raw) ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId } : undefined;
    case 'calibration.source.add':
    case 'calibration.source.remove': {
      const source = decodeCalibrationSource(raw.source);
      return isSetRef(raw) && source !== undefined ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId, source } : undefined;
    }
    case 'calibration.lap.exclude':
    case 'calibration.lap.include': {
      const source = decodeCalibrationSource(raw.source);
      return isSetRef(raw) && source !== undefined && isInteger(raw.lap)
        ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId, source, lap: raw.lap }
        : undefined;
    }
    case 'calibration.override.set':
      return isSetRef(raw) && isString(raw.key) && isNumber(raw.value)
        ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId, key: raw.key, value: raw.value }
        : undefined;
    case 'calibration.override.clear':
      return isSetRef(raw) && isString(raw.key) ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId, key: raw.key } : undefined;
    case 'calibration.choose':
      // `defaults` is an explicit `null`; the bridge's pipeline resolves the set against its session's track.
      return isString(raw.feedId) && (raw.setId === null || isString(raw.setId))
        ? { kind: raw.kind, feedId: raw.feedId as FeedId, setId: raw.setId }
        : undefined;
    case 'calibration.prefer':
      // `null` clears the track's preferred set.
      return isInteger(raw.trackId) && (raw.setId === null || isString(raw.setId))
        ? { kind: raw.kind, trackId: raw.trackId, setId: raw.setId }
        : undefined;
    // The driver-profile actions (C62c): only their shape; the bridge's profile store checks persons, sessions and keys (C73).
    case 'drivers.add': {
      if (!isString(raw.displayName)) return undefined;
      const action: Extract<UiAction, { kind: 'drivers.add' }> = { kind: raw.kind, displayName: raw.displayName };
      if (raw.person !== undefined) {
        if (!isString(raw.person)) return undefined;
        action.person = raw.person;
      }
      if (raw.seat !== undefined) {
        if (!isObject(raw.seat) || !isInteger(raw.seat.team) || !isInteger(raw.seat.raceNumber)) return undefined;
        action.seat = { team: raw.seat.team, raceNumber: raw.seat.raceNumber };
      }
      return action;
    }
    case 'drivers.link':
      return isInteger(raw.team) && isInteger(raw.raceNumber) && (raw.person === null || isString(raw.person))
        ? { kind: raw.kind, team: raw.team, raceNumber: raw.raceNumber, person: raw.person }
        : undefined;
    case 'drivers.exclude':
    case 'drivers.include': {
      const session = decodeSessionRef(raw.session);
      return session !== undefined && isString(raw.person) ? { kind: raw.kind, person: raw.person, session } : undefined;
    }
    case 'drivers.override':
      return isString(raw.person) && isString(raw.key) && isNumber(raw.value) ? { kind: raw.kind, person: raw.person, key: raw.key, value: raw.value } : undefined;
    case 'drivers.override.clear':
      return isString(raw.person) && isString(raw.key) ? { kind: raw.kind, person: raw.person, key: raw.key } : undefined;
    // The plan actions (C73, C76): their shape and the ranges checkable alone; the race's laps are the bridge's check,
    // whether the plan can still be followed is `strategy`'s judgement (C43).
    case 'plan.commit': {
      const policy = decodePolicy(raw.policy);
      return isString(raw.feedId) && isCarSlot(raw.carId) && policy !== undefined
        ? { kind: raw.kind, feedId: raw.feedId as FeedId, carId: raw.carId as CarId, policy }
        : undefined;
    }
    case 'plan.clear':
      return isString(raw.feedId) && isCarSlot(raw.carId) ? { kind: raw.kind, feedId: raw.feedId as FeedId, carId: raw.carId as CarId } : undefined;
    case 'plan.save':
    case 'plan.accept':
    case 'plans.prepare.save':
    case 'plans.prepare.accept': {
      const policy = decodePolicy(raw.policy);
      return isString(raw.feedId) && isCarSlot(raw.carId) && isSlot(raw.slot) && policy !== undefined
        ? { kind: raw.kind, feedId: raw.feedId as FeedId, carId: raw.carId as CarId, slot: raw.slot, policy }
        : undefined;
    }
    case 'plan.remove':
    case 'plan.activate':
    case 'plans.prepare.remove':
    case 'plans.prepare.activate':
      return isString(raw.feedId) && isCarSlot(raw.carId) && isSlot(raw.slot)
        ? { kind: raw.kind, feedId: raw.feedId as FeedId, carId: raw.carId as CarId, slot: raw.slot }
        : undefined;
    case 'session.end':
      return isString(raw.feedId) ? { kind: raw.kind, feedId: raw.feedId as FeedId } : undefined;
    // The basis and saved-plan actions (C62, C62d, C73, C76): only their shape; the bridge checks sessions and plans.
    case 'basis.choose': {
      const basis = decodeSessionBasis(raw.basis);
      const plan = raw.plan === undefined || raw.plan === null || isString(raw.plan);
      return isString(raw.feedId) && basis !== undefined && plan
        ? { kind: raw.kind, feedId: raw.feedId as FeedId, basis, plan: raw.plan as string | null | undefined }
        : undefined;
    }
    case 'plans.round.open': {
      const qualifying = decodeBasisRef(raw.qualifying);
      const practice = mapAll(raw.practice, decodeBasisRef);
      const race = raw.race === undefined ? undefined : decodeRoundRace(raw.race);
      if (!isString(raw.feedId) || qualifying === undefined || !isInteger(raw.team) || practice === undefined) return undefined;
      if (raw.race !== undefined && race === undefined) return undefined;
      const action: Extract<UiAction, { kind: 'plans.round.open' }> = { kind: raw.kind, feedId: raw.feedId as FeedId, qualifying, team: raw.team, practice };
      if (race !== undefined) action.race = race;
      return action;
    }
    case 'plans.race.set': {
      // P1 (contract change 10): decodes a `RoundRace` with its race-length setting
      const race = decodeRaceAssumptions(raw.race);
      return isString(raw.feedId) && race !== undefined ? { kind: raw.kind, feedId: raw.feedId as FeedId, race } : undefined;
    }
    case 'plans.save': {
      if (!isString(raw.feedId)) return undefined;
      const action: Extract<UiAction, { kind: 'plans.save' }> = { kind: raw.kind, feedId: raw.feedId as FeedId };
      if (raw.name !== undefined) {
        if (!isString(raw.name)) return undefined;
        action.name = raw.name;
      }
      if (raw.replaces !== undefined) {
        if (!isString(raw.replaces)) return undefined;
        action.replaces = raw.replaces;
      }
      return action;
    }
    case 'plans.rename':
      return isString(raw.feedId) && isString(raw.id) && isString(raw.name) ? { kind: raw.kind, feedId: raw.feedId as FeedId, id: raw.id, name: raw.name } : undefined;
    case 'plans.delete':
      return isString(raw.feedId) && isString(raw.id) ? { kind: raw.kind, feedId: raw.feedId as FeedId, id: raw.id } : undefined;
    // The profile actions (C62a, C62c, C73, C76): only their shape; the bridge's profile store checks profiles, keys,
    // ranges and sessions.
    case 'profiles.person.create':
      return isString(raw.name) ? { kind: raw.kind, name: raw.name } : undefined;
    case 'profiles.override.set': {
      if (!isString(raw.profile) || !isString(raw.key) || !isString(raw.note)) return undefined;
      const action: Extract<UiAction, { kind: 'profiles.override.set' }> = { kind: raw.kind, profile: raw.profile, key: raw.key, note: raw.note };
      if (raw.value !== undefined) {
        if (!isNumber(raw.value)) return undefined;
        action.value = raw.value;
      }
      if (raw.total !== undefined) {
        if (!isNumber(raw.total)) return undefined;
        action.total = raw.total;
      }
      return action;
    }
    case 'profiles.override.clear':
      return isString(raw.profile) && isString(raw.key) ? { kind: raw.kind, profile: raw.profile, key: raw.key } : undefined;
    case 'profiles.exclude':
    case 'profiles.include': {
      const session = decodeBasisRef(raw.session);
      return isString(raw.profile) && session !== undefined ? { kind: raw.kind, profile: raw.profile, session } : undefined;
    }
    case 'profiles.learn.preview': {
      const sessions = mapAll(raw.sessions, decodeBasisRef);
      const hyper = decodeLearnHyper(raw.hyper);
      return sessions !== undefined && hyper !== undefined ? { kind: raw.kind, sessions, hyper } : undefined;
    }
    case 'profiles.learn.save':
      return isString(raw.preview) ? { kind: raw.kind, preview: raw.preview } : undefined;
    case 'profiles.association.set': {
      const role = decodeProfileRole(raw.role);
      return isString(raw.feedId) && role !== undefined && (raw.profile === null || isString(raw.profile))
        ? { kind: raw.kind, feedId: raw.feedId as FeedId, role, profile: raw.profile }
        : undefined;
    }
    case 'profiles.association.correct': {
      const session = decodeBasisRef(raw.session);
      const role = decodeProfileRole(raw.role);
      return session !== undefined && role !== undefined && (raw.profile === null || isString(raw.profile))
        ? { kind: raw.kind, session, role, profile: raw.profile }
        : undefined;
    }
    default:
      return undefined;
  }
};

/** A profile role (C62c): the track, or a car slot's car, AI driver or human driver, or an actual compound (a game id). */
const decodeProfileRole = (raw: unknown): ProfileRole | undefined => {
  if (!isObject(raw)) return undefined;
  switch (raw.kind) {
    case 'track':
      return { kind: 'track' };
    case 'car':
    case 'aiDriver':
    case 'humanDriver':
      return isCarSlot(raw.car) ? { kind: raw.kind, car: raw.car as CarId } : undefined;
    case 'tyre':
      return isInteger(raw.compound) && raw.compound >= 0 ? { kind: 'tyre', compound: raw.compound } : undefined;
    default:
      return undefined;
  }
};

/** A stored session as a driver-profile action names it (C60's key). */
const decodeSessionRef = (raw: unknown): StoredSessionRef | undefined => {
  if (!isObject(raw) || !isString(raw.sessionUid) || !isString(raw.weekendId) || !isInteger(raw.feedCar)) return undefined;
  return { sessionUid: raw.sessionUid as SessionUid, weekendId: raw.weekendId, feedCar: raw.feedCar as CarId };
};

/** A stored session as a basis names it (C62): session uid and weekend id. */
const decodeBasisRef = (raw: unknown): SessionRef | undefined =>
  isObject(raw) && isString(raw.sessionUid) && isString(raw.weekendId) ? { sessionUid: raw.sessionUid as SessionUid, weekendId: raw.weekendId } : undefined;

/** A basis: a list of practice refs and one qualifying ref or an explicit `null`. */
const decodeSessionBasis = (raw: unknown): SessionBasis | undefined => {
  if (!isObject(raw)) return undefined;
  const practice = mapAll(raw.practice, decodeBasisRef);
  const qualifying = raw.qualifying === null ? null : decodeBasisRef(raw.qualifying);
  return practice === undefined || qualifying === undefined ? undefined : { practice, qualifying };
};

/** The game's forecast array holds at most 64 samples. */
const MAX_FORECAST_SAMPLES = 64;
const WEATHERS: readonly string[] = ['clear', 'lightCloud', 'overcast', 'lightRain', 'heavyRain', 'storm'];

/** One entered forecast row: offset a whole number of ms from 0, a known weather, rain 0 to 100; nothing else is kept. */
const decodeEnteredSample = (raw: unknown): EnteredSample | undefined => {
  if (!isObject(raw) || !isInteger(raw.offsetMs) || raw.offsetMs < 0) return undefined;
  if (!isString(raw.weather) || !WEATHERS.includes(raw.weather)) return undefined;
  if (!isNumber(raw.rainPct) || raw.rainPct < 0 || raw.rainPct > 100) return undefined;
  return { offsetMs: raw.offsetMs as EnteredSample['offsetMs'], weather: raw.weather as EnteredSample['weather'], rainPct: raw.rainPct as EnteredSample['rainPct'] };
};

/** The race's conditions: `imported`, or 1 to 64 entered samples with strictly rising offsets. */
const decodeRaceConditions = (raw: unknown): RaceConditions | undefined => {
  if (!isObject(raw)) return undefined;
  if (raw.kind === 'imported') return { kind: 'imported' };
  if (raw.kind !== 'entered' || !Array.isArray(raw.samples) || raw.samples.length < 1 || raw.samples.length > MAX_FORECAST_SAMPLES) return undefined;
  const samples = mapAll(raw.samples, decodeEnteredSample);
  if (samples === undefined) return undefined;
  return samples.every((sample, i) => i === 0 || sample.offsetMs > (samples[i - 1]?.offsetMs ?? 0)) ? { kind: 'entered', samples } : undefined;
};

/**
 * The race assumptions (C62d): laps a whole number of at least 1, sets `carried` or `fresh`, the conditions. The
 * race-length setting is P1's (contract change 10): until then `null`, not entered (R73).
 */
const decodeRaceAssumptions = (raw: unknown): RoundRace | undefined => {
  if (!isObject(raw) || !isInteger(raw.laps) || raw.laps < 1 || (raw.sets !== 'carried' && raw.sets !== 'fresh')) return undefined;
  const conditions = decodeRaceConditions(raw.conditions);
  return conditions === undefined ? undefined : { laps: raw.laps, sets: raw.sets, conditions, raceLength: null };
};

/**
 * A round's race (C62d): laps a whole number of at least 1 or `null` (none suggested, none entered), sets, the
 * conditions. The race-length setting is P1's (contract change 10): until then `null`, not entered (R73).
 */
const decodeRoundRace = (raw: unknown): RoundRace | undefined => {
  if (!isObject(raw) || (raw.sets !== 'carried' && raw.sets !== 'fresh')) return undefined;
  if (raw.laps !== null && !(isInteger(raw.laps) && raw.laps >= 1)) return undefined;
  const conditions = decodeRaceConditions(raw.conditions);
  return conditions === undefined ? undefined : { laps: raw.laps as number | null, sets: raw.sets, conditions, raceLength: null };
};

/** The learning pipeline's hyperparameters (R16, R25; C73): half-lives in days above 0, ν above 2 (a finite predictive variance). */
const decodeLearnHyper = (raw: unknown): LearnHyper | undefined => {
  if (!isObject(raw) || !isNumber(raw.halfLifeAiDays) || !isNumber(raw.halfLifeHumanDays) || !isNumber(raw.nu)) return undefined;
  if (!(raw.halfLifeAiDays > 0) || !(raw.halfLifeHumanDays > 0) || !(raw.nu > 2)) return undefined;
  return { halfLifeAiDays: raw.halfLifeAiDays, halfLifeHumanDays: raw.halfLifeHumanDays, nu: raw.nu };
};

const isInteger = (value: unknown): value is number => Number.isInteger(value);

/** A calibration action's set: its track and its id. Only the shape; the calibration store checks that the set exists. */
const isSetRef = (raw: Json): raw is Json & { trackId: number; setId: string } => isInteger(raw.trackId) && isString(raw.setId);

/** The car slots of the game's arrays: 0…21 (F1 25 UDP spec: 22 cars). */
const MAX_CAR_SLOT = 21;
const isCarSlot = (value: unknown): value is number => isInteger(value) && value >= 0 && value <= MAX_CAR_SLOT;

const decodeCompound = (raw: unknown): NoiseCompound | undefined =>
  isString(raw) && (NOISE_COMPOUNDS as readonly string[]).includes(raw) ? (raw as NoiseCompound) : undefined;

/** A plan's stops: whole laps of at least 1, strictly ascending, of known compounds. */
const decodeStops = (raw: unknown): Policy['stops'] | undefined => {
  const stops = mapAll(raw, (item) => {
    if (!isObject(item) || !isInteger(item.lap) || item.lap < 1) return undefined;
    const compound = decodeCompound(item.compound);
    return compound === undefined ? undefined : { lap: item.lap, compound };
  });
  if (stops === undefined) return undefined;
  return stops.every((stop, i) => i === 0 || stop.lap > (stops[i - 1]?.lap ?? 0)) ? stops : undefined;
};

/** A plan slot of `PLAN_SLOTS`. */
const isSlot = (value: unknown): value is Slot => (PLAN_SLOTS as readonly unknown[]).includes(value);

/**
 * A plan's policy (SP4.3d spec §5.1): its stops and, before the start, its start compound (§7.2: one of
 * `NOISE_COMPOUNDS`, else the policy is invalid), rebuilt from the known fields. An old client's or sidecar's `triggers`
 * field is accepted and dropped: old recordings replay, their triggers ignored.
 */
const decodePolicy = (raw: unknown): Policy | undefined => {
  if (!isObject(raw)) return undefined;
  const stops = decodeStops(raw.stops);
  if (stops === undefined) return undefined;
  if (raw.startCompound === undefined) return { stops };
  const startCompound = decodeCompound(raw.startCompound);
  return startCompound === undefined ? undefined : { startCompound, stops };
};

const decodeCalibrationSource = (raw: unknown): CalibrationSource | undefined => {
  if (!isObject(raw) || !isString(raw.sessionUid) || !isString(raw.weekendId)) return undefined;
  if (!isInteger(raw.feedCar) || !isInteger(raw.car) || !isInteger(raw.firstLap)) return undefined;
  const excludedLaps = mapAll(raw.excludedLaps, (lap) => (isInteger(lap) ? lap : undefined));
  if (excludedLaps === undefined) return undefined;
  return {
    sessionUid: raw.sessionUid as SessionUid, weekendId: raw.weekendId, feedCar: raw.feedCar as CarId, car: raw.car as CarId, firstLap: raw.firstLap, excludedLaps,
  };
};
