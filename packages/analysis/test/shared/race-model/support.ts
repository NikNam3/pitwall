// Shared by the race model's builder tests (simulator switch Task B; math §2.1–§2.8, §12; R87, R90–R93; C39, C43, C50,
// C62c, C84): a 20-car race on a committed track file with the empty run snapshot (`withDeclaredProfiles`: every key its
// declared default, R92), its refined outputs as the scheduler hands them over (every model estimator's `refined:<id>`
// output, its `live` and `next` the snapshot's values, and every unit aggregate `<unit>-refined` over them), the point
// values and roles the builder reads (`pointValuesOf`, `rolesOf`, Task A), and a hand-built build context. Planted values
// go through `plant`, so a test names a profile and a key, never a ref format. No profile file, no data dir (C84).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ActualCompound,
  carId,
  known,
  NOISE_COMPOUNDS,
  trackDataOf,
  unknown,
  validateTrackFile,
  VisualCompound,
  type CarId,
  type CarState,
  type Corners,
  type EntryKey,
  type FrameNumber,
  type Known,
  type ModelContext,
  type ModelRoles,
  type NoiseCompound,
  type PointValues,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type TrackHazard,
  type TyreSet,
  type ValueRef,
} from '@pitwall/domain';
import { asOfNow, type AsOfView, type EngineView, type Estimator } from '@pitwall/engine/readers';
import { carState, engineView } from '../../../../../test-support/builders/index.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import { lobbyFactorAt } from '../../../src/race-hazard/lobby.ts';
import { configOf, defaultCurve } from '../../../src/race-interaction/bands.ts';
import { entryOf } from '../../../src/shared/entries/index.ts';
import { wetParamsOf } from '../../../src/shared/forecast-field/wet-params.ts';
import { MODEL_ESTIMATORS, MODEL_REFINED, pointValuesOf, rolesOf, type ModelValues } from '../../../src/shared/model-values/index.ts';
import { refinedId, unitRefinedCalculator, type LiveOutput } from '../../../src/shared/refine/index.ts';

const ROOT = join(import.meta.dirname, '../../../../..');

/** The race's race-length setting: every per-setting value is read at it (R68). */
export const RL: RaceLength = 'medium';

/** The committed track the race runs on: its file states every per-track default (the hazard and lane losses included, C62b). */
export const TRACK_ID = 26;

/** The field: 20 cars, two per team; slots 0–18 AI-driven, slot 19 a person (Participants' driver id 255, unassigned). */
export const CARS = 20;
export const HUMAN_SLOT = 19;
const HUMAN_DRIVER_ID = 255;

/** The session's slicks by visual compound (soft C4, medium C3, hard C2) and the wet-weather tyres. */
const COMPOUND_OF: Readonly<Record<NoiseCompound, { actual: ActualCompound; visual: VisualCompound; life: number }>> = {
  soft: { actual: ActualCompound.C4, visual: VisualCompound.soft, life: 20 },
  medium: { actual: ActualCompound.C3, visual: VisualCompound.medium, life: 30 },
  hard: { actual: ActualCompound.C2, visual: VisualCompound.hard, life: 40 },
  inter: { actual: ActualCompound.inter, visual: VisualCompound.inter, life: 25 },
  wet: { actual: ActualCompound.wet, visual: VisualCompound.wet, life: 35 },
};

/** The compound each slot runs: the field spread over all five, so the start association names every tyre role (C62c). */
export const compoundOfSlot = (slot: number): NoiseCompound => (NOISE_COMPOUNDS[slot % NOISE_COMPOUNDS.length] as NoiseCompound);

/** A tyre set of `compound` (the game's usable life per compound), fresh unless `used`. */
export const tyreSet = (compound: NoiseCompound, o: { used?: boolean; fitted?: boolean; life?: number } = {}): TyreSet => ({
  actualCompound: COMPOUND_OF[compound].actual,
  visualCompound: COMPOUND_OF[compound].visual,
  wearPct: o.used === true ? 25 : 0,
  available: o.used !== true,
  fitted: o.fitted === true,
  recommendedSession: 0,
  lifeSpanLaps: (o.life ?? COMPOUND_OF[compound].life) + 5,
  usableLifeLaps: o.life ?? COMPOUND_OF[compound].life,
  lapDeltaMs: 0,
});

/** Every car's sets: one fresh set of every compound, the slot's compound fitted. */
const setsOf = (fitted: NoiseCompound): CarState['tyres']['sets'] => {
  const sets = NOISE_COMPOUNDS.map((c) => tyreSet(c, { fitted: c === fitted }));
  return known({ sets, fittedIdx: NOISE_COMPOUNDS.indexOf(fitted) }, 0);
};

/** A car-driver span of `car` open since frame 1 (C26). */
export const openDriverSpan = (car: CarId, kind: 'ai' | 'human') => ({
  machine: 'car-driver',
  id: 0,
  carId: car,
  kind,
  start: 10,
  confirmed: true,
  detail: null,
  startFrame: 1 as FrameNumber,
});

/** The committed track file of `trackId` as `view.track` holds it (C62b). */
export function committedTrack(trackId: number): EngineView['track'] {
  const v = validateTrackFile(JSON.parse(readFileSync(join(ROOT, `data/tracks/${trackId}.json`), 'utf8')));
  return v.ok ? known(trackDataOf(v.file), 0) : unknown('notApplicable');
}

/** The 20 cars: team `slot / 2`, AI driver id `30 + slot` (the human slot 255), on `compoundOfSlot`, named by Participants. */
const fieldCars = (): CarState[] =>
  Array.from({ length: CARS }, (_, slot) => {
    const compound = compoundOfSlot(slot);
    return carState({
      id: carId(slot),
      identity: { teamId: Math.floor(slot / 2), driverId: slot === HUMAN_SLOT ? HUMAN_DRIVER_ID : 30 + slot, raceNumber: 2 + slot },
      tyres: { actualCompound: COMPOUND_OF[compound].actual, visualCompound: COMPOUND_OF[compound].visual, sets: setsOf(compound) },
      updatedAt: { participants: 0 },
    });
  });

/** The race's view before its refined outputs: the field, the committed track, the declared run snapshot (R92). */
export function declaredRaceView(config: EngineView['config'] = {}): EngineView {
  const cars = fieldCars();
  const view = engineView({
    cars,
    session: { trackId: TRACK_ID, totalLaps: 50, settings: { raceLength: RL, safetyCar: 'standard', aiDifficulty: 95 } },
    situation: {
      weekendPhase: { kind: 'race', format: 'grandPrix' },
      byMachine: { 'car-driver': cars.map((c) => openDriverSpan(c.id, c.id === HUMAN_SLOT ? 'human' : 'ai')) },
    } as never,
    track: committedTrack(TRACK_ID),
    config,
  });
  return withDeclaredProfiles(view);
}

/** The entry key a held key belongs to (its key without `#<rl>`). */
const rootOf = (key: EntryKey): EntryKey => key.split('#')[0] as EntryKey;

type ByProfile = Record<ProfileId, Record<EntryKey, ProfileValue>>;

/** `byProfile` restricted to `e`'s own entries (as its `refined:<id>` output holds them). */
const ownOf = (byProfile: Readonly<ByProfile>, e: Estimator<unknown>): ByProfile => {
  const own = new Set(e.entries);
  const out: ByProfile = {};
  for (const [profile, byKey] of Object.entries(byProfile)) {
    const mine = Object.entries(byKey).filter(([key]) => own.has(rootOf(key)));
    if (mine.length > 0) out[profile] = Object.fromEntries(mine);
  }
  return out;
};

/** The model estimators a unit aggregate (`<unit>-refined`) unions: the estimators of its unit's entries. */
export const estimatorsOf = (aggregate: string): Estimator<unknown>[] => {
  const unit = aggregate.replace(/-refined$/, '');
  const mine = MODEL_ESTIMATORS.filter((e) => e.entries.some((key) => entryOf(key)?.owner === unit));
  if (mine.length === 0) throw new Error(`no model estimator of ${aggregate}`);
  return mine;
};

/**
 * `aggregates` (unit aggregates as the scheduler hands them over, `<unit>-refined` → its output) with every model
 * estimator's `refined:<id>` output beside them, as the scheduler holds both: a known aggregate's values of the
 * estimator's own entries as its `live` and `next`, an unknown aggregate's reason as the estimator's output; an aggregate
 * absent from the map leaves its estimators' outputs absent. Outputs of other ids are kept.
 */
export function withEstimatorOutputs(aggregates: ReadonlyMap<string, unknown>): Map<string, unknown> {
  const out = new Map<string, unknown>(aggregates);
  for (const id of MODEL_REFINED) {
    if (!aggregates.has(id)) continue;
    const agg = aggregates.get(id) as Known<{ byProfile: ByProfile }>;
    for (const e of estimatorsOf(id)) {
      if (!agg.known) {
        out.set(refinedId(e.id), agg);
        continue;
      }
      const own = ownOf(agg.value.byProfile, e);
      out.set(refinedId(e.id), known<LiveOutput>({ live: own, next: own, levels: [], nextLevels: [] }, agg.at));
    }
  }
  return out;
}

/**
 * `view` with its refined outputs: every model estimator's `refined:<id>` output over the run snapshot's values of its own
 * entries (`transform` may move them, by profile and key), and every unit aggregate computed over them by its own rule
 * (`unitRefinedCalculator`).
 */
export function withRefinedOutputs(view: EngineView, transform: (profile: ProfileId, key: EntryKey, v: ProfileValue) => ProfileValue = (_p, _k, v) => v): EngineView {
  if (!view.profiles.known) throw new Error('no profiles in the view');
  const values: ByProfile = {};
  for (const [profile, byKey] of Object.entries(view.profiles.value.values as Readonly<ByProfile>))
    values[profile] = Object.fromEntries(Object.entries(byKey).map(([key, v]) => [key, transform(profile, key, v)]));
  const outputs = new Map<string, unknown>(view.outputs);
  for (const e of MODEL_ESTIMATORS) {
    const own = ownOf(values, e);
    outputs.set(refinedId(e.id), known<LiveOutput>({ live: own, next: own, levels: [], nextLevels: [] }, 0));
  }
  for (const id of MODEL_REFINED) outputs.set(id, unitRefinedCalculator(id, estimatorsOf(id)).compute({ ...view, outputs }));
  return { ...view, outputs };
}

/** A known value, or the test fails with its reason. */
export const known$ = <T>(k: Known<T>, what = 'value'): T => {
  if (!k.known) throw new Error(`${what} unknown: ${k.reason}`);
  return k.value;
};

/** The roles of `view` (Task A's `rolesOf`). */
export const rolesOfView = (view: EngineView): ModelRoles => known$(rolesOf(asOfNow(view)), 'roles');

/** The point values of `view` at `roles` (Task A's `pointValuesOf`, the refined outputs' `live`). */
export const pointsOfView = (view: EngineView, roles: ModelRoles = rolesOfView(view)): PointValues => known$(pointValuesOf(asOfNow(view), roles, 'live'), 'points');

/** The race view with its refined outputs, its roles and its point values (the snapshot-sized point set, review A13). */
export function declaredRace(config: EngineView['config'] = {}): { view: EngineView; asOf: AsOfView; roles: ModelRoles; points: PointValues } {
  const view = withRefinedOutputs(declaredRaceView(config));
  const roles = rolesOfView(view);
  return { view, asOf: asOfNow(view), roles, points: pointsOfView(view, roles) };
}

/** The ref a read of (`profile`, `key`) at `RL` resolves to in `points`: its `#<rl>` copy where the points hold one, else the pooled key. */
export const refOf = (points: Readonly<PointValues>, profile: ProfileId, key: EntryKey): ValueRef => {
  const at: ValueRef = `${profile}|${key}#${RL}`;
  return Object.hasOwn(points, at) ? at : `${profile}|${key}`;
};

/** `points` with (`profile`, `key`) at `value` (the ref the model reads at `RL`). */
export const plant = (points: Readonly<PointValues>, profile: ProfileId, key: EntryKey, value: number): PointValues => ({ ...points, [refOf(points, profile, key)]: value });

/** `points` with every pair of `values` planted. */
export const plantAll = (points: Readonly<PointValues>, values: readonly (readonly [ProfileId, EntryKey, number])[]): PointValues =>
  values.reduce<PointValues>((p, [profile, key, v]) => plant(p, profile, key, v), { ...points });

/** `points` without (`profile`, `key`) (pooled and every setting's copy): a value no output holds (C3). */
export const without = (points: Readonly<PointValues>, profile: ProfileId, key: EntryKey): PointValues =>
  Object.fromEntries(Object.entries(points).filter(([ref]) => ref !== `${profile}|${key}` && !ref.startsWith(`${profile}|${key}#`)));

/** Profile `profile`'s value of `key` at `RL` as the model reads it. */
export const valueIn = (m: ModelValues, profile: ProfileId, key: EntryKey): number => known$(m.read(profile, key, RL), `${profile}|${key}`);

/** Every corner at 1: a set before it has worn (R90). */
export const EVEN: Corners<number> = { fl: 1, fr: 1, rl: 1, rr: 1 };

/** Each car's corner shares per compound (R90): every compound even unless `over` gives a car's. */
export const cornerShares = (over: Readonly<Record<number, Partial<Record<NoiseCompound, Corners<number>>>>> = {}): ModelContext['cornerShare'] =>
  Array.from({ length: CARS }, (_, slot) => Object.fromEntries(NOISE_COMPOUNDS.map((c) => [c, over[slot]?.[c] ?? EVEN])) as Record<NoiseCompound, Corners<number>>);

/** The build context (plain, fixed for the race): the game's usable lives, the track file's hazard, grid slots 1–20. */
export function contextOf(view: EngineView, over: Partial<ModelContext> = {}): ModelContext {
  const track = known$(view.track, 'track');
  const hazard = structuredClone(known$(track.defaults.hazard, 'hazard').value) as TrackHazard;
  const { level: _level, ...passCurve } = defaultCurve(configOf(view.config));
  return {
    usableLifeLaps: Object.fromEntries(NOISE_COMPOUNDS.map((c) => [c, COMPOUND_OF[c].life])) as Record<NoiseCompound, number | null>,
    hazardFile: hazard,
    lapsTotal: 50,
    passCurve,
    cornerShare: cornerShares(),
    slots: Array.from({ length: CARS }, (_, slot) => slot + 1),
    difficulty: 95,
    stretchEndFraction: 0.9,
    // the lobby's SC setting as its one owner maps it (Task H round 2, C43)
    lobbyFactor: known$(lobbyFactorAt(view), 'lobby'),
    wet: wetParamsOf(view),
    limitPct: 70,
    ...over,
  };
}

/** The game's code of a noise compound's tyre role in this race (the association's `tyre:<code>`). */
export const tyreCode = (roles: ModelRoles, compound: NoiseCompound): number => Number(String(roles.tyres[compound]).replace(/^tyre:/, ''));

/** The driver profile car `slot` reads for its role now (an unassigned human: `driver:defaults`, C62c). */
export const driverOf = (roles: ModelRoles, slot: number): ProfileId => {
  const c = roles.cars[slot];
  if (c === null || c === undefined) throw new Error(`no roles for slot ${slot}`);
  return c.role === 'ai' ? (c.ai as ProfileId) : c.human;
};
