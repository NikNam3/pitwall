// Shared by M8's refinement tests (race model Plan 2 M8; math §3, §3.2, §10; C39, C62, C62a, C62c): toy level
// estimators over real catalogue keys (the refine calculators look entries up in `ALL_ENTRIES`), learned values with
// their recorded ν, a stored basis session, and the view a round or refined calculator runs on.
import {
  carDriverSpans,
  carId,
  known,
  weekendPhaseSpans,
  type ActualCompound,
  type Association,
  type CarKey,
  type EntryKey,
  type FrameNumber,
  type LapRecord,
  type OpenSpan,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionUid,
  type Span,
  type ValueRef,
} from '@pitwall/domain';
import type {
  BasisContext,
  Calculator,
  DeepReadonly,
  EngineView,
  Estimator,
  EstimatorId,
  IncrementalCalculator,
  Observation,
  ProfileValues,
  QuickCalculator,
  ReadValue,
  SessionSlice,
  StoredSession,
} from '@pitwall/engine/readers';
import { engineView, history, lap } from '../../../../../test-support/builders/index.ts';
import { pv } from '../../../../engine/test/support/profile-values.ts';

/**
 * A calculator's output computed from scratch on `view` (C31.3): an incremental one's `init` over the projection, then
 * its `output`; a quick one's `compute`. How a test without a run reads a refined calculator's output.
 */
export function fromScratch<Out>(calc: QuickCalculator<Out> | IncrementalCalculator<unknown, Out>, view: EngineView): Out;
export function fromScratch(calc: Calculator, view: EngineView): unknown;
export function fromScratch(calc: Calculator, view: EngineView): unknown {
  return calc.kind === 'quick' ? calc.compute(view) : calc.output(calc.init(view), view);
}

/**
 * A run's passes of `calc` over `views` (in frame order, each view's delta from the one before) as the scheduler makes
 * them, for a budget: an incremental calculator's accumulator is made by `init` on `before` when this is called (so
 * outside the timer), each pass folds its view's delta (`update`) and gives its `output`; a quick one computes each view.
 */
export function passesFrom(calc: Calculator, before: EngineView, views: readonly EngineView[]): () => void {
  if (calc.kind === 'quick') {
    return () => {
      for (const v of views) calc.compute(v);
    };
  }
  let acc = calc.init(before);
  return () => {
    for (const v of views) {
      acc = calc.update(acc, v.delta, v);
      calc.output(acc, v);
    }
  };
}

/** The ν the tests record with every learned value and τ (R25a): large, so the Student-t is the normal to 0.1 %. */
export const NU_NORMAL = 1000;

/** A learned value `value ± total` (own `own`), learned under ν `nu` (its provenance's `hyper.nu`, R25a), from `sessions`. */
export const learned = (value: number, total: number, o: { own?: number; nu?: number; sessions?: { sessionUid: string; weekendId: string }[]; sensitivities?: Record<ValueRef, number> } = {}): ProfileValue =>
  pv(value, total, o.own ?? total, {
    df: 30,
    sensitivities: o.sensitivities ?? {},
    source: {
      kind: 'learned',
      sessions: (o.sessions ?? []).map((ref) => ({ ref, stats: 'toy' })),
      used: {},
      hyper: { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: o.nu ?? NU_NORMAL },
      against: '',
      gameVersion: null,
      estimatorVersion: 1,
      learnedAt: '2026-11-01T00:00:00Z',
    },
  });

/** A value reference. */
export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** A value's number (its `known` value). */
export const num = (v: DeepReadonly<ProfileValue> | undefined): number => {
  if (v === undefined || !v.value.known) throw new Error('num: no known value');
  return v.value.value;
};

// ---------------------------------------------------------------------------------------------------------------------
// Toy level estimators

/** Per profile the number of laps and the sum of their times (each lap's time carries one sample of the session value). */
export type ToyStat = Readonly<Record<ProfileId, { n: number; sum: number }>>;

/** Which profile a lap belongs to for a toy of this profile type. */
export type ToyType = 'track' | 'driver' | 'car' | 'tyre';

/** The game's compound id the toys give an actual compound: the inter 7, every other 16. */
export const compoundIdOf = (c: ActualCompound): number => (c === 'inter' ? 7 : 16);

/** The frames of `ranges` contain `frame`. */
const inRanges = (ranges: readonly { from: FrameNumber; to?: FrameNumber }[], frame: FrameNumber): boolean => ranges.some((r) => r.from <= frame && (r.to === undefined || frame < r.to));

/** The profile a lap belongs to in `slice` for a toy of `type`: by the slice's association and role frames. */
const profileOfLap = (slice: DeepReadonly<SessionSlice>, lapRecord: DeepReadonly<LapRecord>, type: ToyType): ProfileId | null => {
  const slot = lapRecord.carId as number;
  if (type === 'track') return slice.association.track;
  if (type === 'car') return slice.association.car[slot] ?? null;
  if (type === 'tyre') return slice.association.tyre[compoundIdOf(lapRecord.actualCompound)] ?? null;
  const frames = slice.roleFrames.find((r) => r.car === lapRecord.carId);
  if (frames === undefined) return null;
  if (inRanges(frames.ai, lapRecord.frame)) return slice.association.aiDriver[slot] ?? null;
  if (inRanges(frames.human, lapRecord.frame)) return slice.association.humanDriver[slot] ?? 'driver:defaults';
  return null;
};

/** What a toy subtracts from each profile's mean: the value `key` of the profile `of` gives (its sensitivity −1). */
export type ToyMinus = { key: EntryKey; of: (profile: ProfileId, slice: { track: ProfileId }) => ProfileId };

/** A field a toy subtracts from each profile's mean: the mean of `key` over the profiles `of` gives (each sensitivity −1/n). */
export type ToyField = { key: EntryKey; of: (profile: ProfileId) => readonly ProfileId[] };

/** Every read a toy's `observe` made: the profile, the key and the value it got (`undefined`: none). */
export type ToyRead = { profile: ProfileId; key: EntryKey; value: number | undefined };

/**
 * A toy level estimator `id` of one kind-1 entry `key` (and `extra` entries it holds but never observes): per profile the
 * laps' mean time as its session value θ_s, variance `sigma² / n`, less each `minus` value `read` gives (sensitivity −1).
 * `reads` record every read in `seen`. Its `estimate` is never used by refinement and returns nothing.
 */
export const toyLevel = (o: {
  id: EstimatorId;
  key: EntryKey;
  type: ToyType;
  sigma?: number;
  extra?: readonly EntryKey[];
  minus?: readonly ToyMinus[];
  field?: ToyField;
  levelReads?: readonly EstimatorId[];
  reads?: readonly EstimatorId[];
  subtracts?: readonly EntryKey[];
  seen?: ToyRead[];
}): Estimator<ToyStat> => {
  const sigma = o.sigma ?? 100;
  const tracks = new WeakMap<object, ProfileId>();
  return {
    id: o.id,
    unit: 'toy',
    entries: [o.key, ...(o.extra ?? [])],
    isolatedBy: 'the toy laps',
    reads: o.reads ?? o.levelReads ?? [],
    ...(o.levelReads !== undefined && { levelReads: o.levelReads }),
    ...(o.subtracts !== undefined && { subtracts: o.subtracts }),
    kind: 'quick',
    version: 1,
    parents: {},
    measure: (slice) => {
      const out: Record<ProfileId, { n: number; sum: number; track?: ProfileId }> = {};
      for (const l of slice.projection.laps) {
        const p = profileOfLap(slice, l, o.type);
        if (p === null) continue;
        out[p] = { n: (out[p]?.n ?? 0) + 1, sum: (out[p]?.sum ?? 0) + l.lapTimeMs };
      }
      tracks.set(out, slice.association.track);
      return out;
    },
    empty: {},
    combine: (a, b) => {
      const out: Record<ProfileId, { n: number; sum: number }> = { ...a };
      for (const [p, s] of Object.entries(b)) out[p] = { n: (out[p]?.n ?? 0) + s.n, sum: (out[p]?.sum ?? 0) + s.sum };
      return out;
    },
    subtract: (a, b) => Object.fromEntries(Object.entries(a).map(([p, s]) => [p, { n: s.n - (b[p]?.n ?? 0), sum: s.sum - (b[p]?.sum ?? 0) }]).filter(([, s]) => (s as { n: number }).n > 0)),
    discount: (s, f) => Object.fromEntries(Object.entries(s).map(([p, x]) => [p, { n: x.n * f, sum: x.sum * f }])),
    estimate: () => ({}),
    fromValue: () => ({}),
    observe: (s, read: ReadValue) => {
      const track = tracks.get(s) ?? 'track:3';
      const values: Record<ValueRef, Observation> = {};
      for (const [p, { n, sum }] of Object.entries(s)) {
        if (!(n > 0)) continue;
        let value = sum / n;
        const sensitivities: Record<ValueRef, number> = {};
        for (const m of o.minus ?? []) {
          const at = m.of(p, { track });
          const v = read(at, m.key);
          o.seen?.push({ profile: at, key: m.key, value: v !== undefined && v.value.known ? v.value.value : undefined });
          if (v === undefined || !v.value.known) continue;
          value -= v.value.value;
          sensitivities[ref(at, m.key)] = -1;
        }
        if (o.field !== undefined) {
          const field = o.field.of(p).flatMap((q) => {
            const v = read(q, o.field?.key as EntryKey);
            return v !== undefined && v.value.known ? [{ q, x: v.value.value }] : [];
          });
          for (const { q, x } of field) {
            value -= x / field.length;
            sensitivities[ref(q, o.field.key)] = -1 / field.length;
          }
        }
        values[ref(p, o.key)] = { kind: 'normal', value, variance: (sigma * sigma) / n, df: Math.max(1, n - 1), sensitivities };
      }
      return { values, blocks: [] };
    },
  };
};

/** The field's level E: `session-levels.levels` over T (`session-levels.base`, a pctLap level), each lap one sample. */
export const toyField = (o: { seen?: ToyRead[]; minus?: readonly ToyMinus[] } = {}) =>
  toyLevel({ id: 'session-levels.levels', key: 'session-levels.base', type: 'track', extra: ['session-levels.base.tauRound', 'session-levels.difficultySlope'], ...o });

/** A driver role's pace level: `driver-pace.offset` (entry scale), samples in % of lap. */
export const toyDriverPace = (o: { seen?: ToyRead[]; sigma?: number } = {}) => toyLevel({ id: 'driver-pace.offset', key: 'driver-pace.offset', type: 'driver', sigma: o.sigma ?? 0.001, ...o });

/** The tyre factor a toy driver wear observation is measured against (its sensitivity −1). */
export const WEAR_TYRE_REF = ref('tyre:16', 'wear-factors.tyre');
/** The track's correction of compound 16, which the tyre factor and every driver's wear factor read. */
export const WEAR_TRACK_REF = ref('track:3', 'wear-factors.trackCorrection.16');

/**
 * A driver role's wear level shaped like E12's (M8c): `wear-factors.driver` (a log level), each lap one sample, measured
 * against the tyre factor `tyre:16|wear-factors.tyre` (read, sensitivity −1), so every observation and every learned
 * value reads a chain of values outside the term.
 */
export const toyDriverWear = (o: { seen?: ToyRead[]; sigma?: number } = {}) =>
  toyLevel({
    id: 'wear-factors.driver',
    key: 'wear-factors.driver',
    type: 'driver',
    sigma: o.sigma ?? 5,
    minus: [{ key: 'wear-factors.tyre', of: () => 'tyre:16' }],
    ...(o.seen !== undefined && { seen: o.seen }),
  });

/**
 * The values `toyDriverWear` reads: per driver i its wear factor 100 + i ± 3 (own 2) learned against the tyre factor and
 * the track's correction (sensitivities 0.8 and 0.6), its τs (5 %, 8 %); the tyre factor 64 ± 4 learned against the track's
 * correction (0.5); the correction 1 ± 0.05; the population's τs.
 */
export const driverWearValues = (drivers: readonly ProfileId[]): ProfileValues => {
  const tau = { 'wear-factors.driver.tauRound': learned(0.05, 0), 'wear-factors.driver.tauSession': learned(0.08, 0) };
  return {
    ...Object.fromEntries(
      drivers.map((d, i) => [d, { 'wear-factors.driver': learned(100 + i, 3, { own: 2, sensitivities: { [WEAR_TYRE_REF]: 0.8, [WEAR_TRACK_REF]: 0.6 } }), ...tau }]),
    ),
    'driver:ai-population': { 'wear-factors.driver': learned(100, 6), ...tau },
    'driver:defaults': { 'wear-factors.driver': learned(100, 8), ...tau },
    'tyre:16': { 'wear-factors.tyre': learned(64, 4, { own: 3, sensitivities: { [WEAR_TRACK_REF]: 0.5 } }) },
    'track:3': { 'wear-factors.trackCorrection.16': learned(1, 0.05) },
  };
};

/**
 * A driver role's wear level shaped like E12's against the field (M8d): `toyDriverWear`'s, each driver's sample also
 * less the mean wear factor of every other driver `drivers` names (the leave-one-out field, sensitivity −1/19 each with
 * 20 drivers), so each observation reads the other drivers' values; `basisOnly` observes the stored sessions only (the
 * live session's statistic empty).
 */
export const toyDriverWearField = (drivers: readonly ProfileId[], o: { basisOnly?: readonly string[] } = {}): Estimator<ToyStat> => {
  const toy = toyLevel({
    id: 'wear-factors.driver',
    key: 'wear-factors.driver',
    type: 'driver',
    sigma: 5,
    minus: [{ key: 'wear-factors.tyre', of: () => 'tyre:16' }],
    field: { key: 'wear-factors.driver', of: (p) => drivers.filter((d) => d !== p) },
  });
  const basis = o.basisOnly;
  if (basis === undefined) return toy;
  return { ...toy, measure: (slice, ctx) => (basis.includes(slice.ref.sessionUid) ? toy.measure(slice, ctx) : {}) };
};

/**
 * `driverWearValues` with each driver's wear factor also learned against every other driver's (sensitivity −0.03 each):
 * the leave-one-out field E12 learns against.
 */
export const driverWearFieldValues = (drivers: readonly ProfileId[]): ProfileValues => {
  const base = driverWearValues(drivers) as Record<ProfileId, Record<EntryKey, ProfileValue>>;
  return {
    ...base,
    ...Object.fromEntries(
      drivers.map((d, i) => {
        const sensitivities: Record<ValueRef, number> = { [WEAR_TYRE_REF]: 0.8, [WEAR_TRACK_REF]: 0.6 };
        for (const other of drivers) if (other !== d) sensitivities[ref(other, 'wear-factors.driver')] = -0.03;
        return [d, { ...base[d], 'wear-factors.driver': learned(100 + i, 3, { own: 2, sensitivities }) }];
      }),
    ),
  };
};

// ---------------------------------------------------------------------------------------------------------------------
// Laps, spans, stored sessions and the view

/** A toy lap: car `car`, its time `ms` (the sample), completing on frame `frame`; `compound` its actual compound. */
export const toyLap = (car: number, lapNumber: number, ms: number, frame: FrameNumber, compound: ActualCompound = 'C3'): LapRecord =>
  lap({ carId: carId(car), lapNumber, lapTimeMs: ms, frame, completedAt: frame * 1000, actualCompound: compound });

/** `n` laps of car `car` at `ms` each, completing on frames `from`, `from + 1`, … */
export const laps = (car: number, n: number, ms: number, from: FrameNumber = 10, compound: ActualCompound = 'C3'): LapRecord[] =>
  Array.from({ length: n }, (_, i) => toyLap(car, i + 1, ms, from + i, compound));

/** A closed car-driver span of car `car` driven by `kind` over frames `[from, to)`. */
export const driverSpan = (car: number, kind: 'ai' | 'human', from: FrameNumber, to: FrameNumber, id = 0): Span => ({
  machine: carDriverSpans.machine,
  id,
  carId: carId(car),
  kind,
  start: from * 1000,
  end: to * 1000,
  confirmed: true,
  detail: undefined,
  startFrame: from,
  endFrame: to,
});

/** An open car-driver span of car `car` driven by `kind` since frame `from`. */
export const openDriverSpan = (car: number, kind: 'ai' | 'human', from: FrameNumber, id = 0): OpenSpan => ({
  machine: carDriverSpans.machine,
  id,
  carId: carId(car),
  kind,
  start: from * 1000,
  confirmed: true,
  detail: undefined,
  startFrame: from,
});

/** A stored session's closed weekend-phase span of `kind` over frames `[0, 10_000)`. */
const phaseSpan = (kind: 'practice' | 'qualifying' | 'race'): Span => ({
  machine: weekendPhaseSpans.machine,
  id: 0,
  kind,
  start: 0,
  end: 10_000_000,
  confirmed: true,
  detail: kind === 'race' ? { format: 'grandPrix' } : { format: kind === 'practice' ? 'p1' : 'oneShot', segment: undefined },
  startFrame: 0,
  endFrame: 10_000,
});

/** The seats of the toy sessions by car slot: team id = slot, race number 10 + slot (My Team's car 41 is slot 4's). */
export const seatOf = (slot: number): CarKey => (slot === 4 ? { teamId: 104, raceNumber: 41 } : { teamId: slot, raceNumber: 10 + slot });

/**
 * A stored basis session `uid` of `kind` (C39, C62): its laps, its car-driver spans (closed), its recorded final
 * association, its seats (`seats[slot]`, default `seatOf`), its settings (AI difficulty 90 unless given).
 */
export const stored = (o: {
  uid: string;
  kind?: 'practice' | 'qualifying' | 'race';
  laps: LapRecord[];
  spans?: Span[];
  association: Association;
  seats?: CarKey[];
  difficulty?: number;
  startedAt?: string;
  /** Its weekend id (default `w1`). */
  weekendId?: string;
}): StoredSession => {
  const slots = Math.max(o.association.car.length, o.association.aiDriver.length, o.association.humanDriver.length, o.seats?.length ?? 0);
  return {
    sessionUid: o.uid as SessionUid,
    weekendId: o.weekendId ?? 'w1',
    playerCar: carId(0),
    cars: Array.from({ length: slots }, (_, slot) => ({ carId: carId(slot), carKey: o.seats?.[slot] ?? seatOf(slot) })),
    projection: history({ laps: o.laps, spans: { [carDriverSpans.machine]: o.spans ?? [], [weekendPhaseSpans.machine]: [phaseSpan(o.kind ?? 'practice')] } }),
    association: o.association,
    startedAt: o.startedAt ?? '2026-11-20T10:00:00Z',
    settings: { aiDifficulty: known(o.difficulty ?? 90, 0), equalCars: known(false, 0), totalLaps: known(5, 0) },
  };
};

/** The basis of the toy session: these stored sessions, the player's seat slot 0's. */
export const basisOf = (sessions: StoredSession[]): BasisContext => ({
  basis: { practice: sessions.filter((s) => s.projection.spans[weekendPhaseSpans.machine]?.[0]?.kind === 'practice').map((s) => ({ sessionUid: s.sessionUid, weekendId: s.weekendId })), qualifying: null },
  player: seatOf(0),
  sessions,
});

/** The toy association: track 3, cars by team, compound 16 (and the inter 7), AI drivers 5 and 6, human frames none. */
export const association = (o: Partial<Association> = {}): Association => ({
  track: 'track:3',
  car: ['car:0', 'car:1'],
  tyre: { 16: 'tyre:16', 7: 'tyre:7' },
  aiDriver: ['driver:ai:5', 'driver:ai:6'],
  humanDriver: [null, null],
  ...o,
});

/**
 * The view a round or refined calculator runs on: this session's laps and car-driver spans (closed in the projection,
 * open in the situation), its weekend phase (`kind`), the race-length setting of the live state, the profiles view
 * (`values` for every profile `assoc` names and the populations: C39), the basis and the upstream outputs. Each live
 * car slot's identity (team, race number) is `seats[slot]`, default `seatOf(slot)`: the seat the basis sessions give
 * that slot (C62: the same car across sessions by team and race number), named by Participants (`updatedAt.participants`,
 * as a real view's) unless `unnamed` lists the slot: its identity stays, but no Participants packet named it.
 */
export const refineView = (o: {
  laps?: LapRecord[];
  spans?: Span[];
  open?: OpenSpan[];
  kind?: 'practice' | 'qualifying' | 'race';
  raceLength?: RaceLength | 'unknown';
  assoc?: Association;
  values: ProfileValues;
  basis?: StoredSession[];
  outputs?: ReadonlyMap<string, unknown>;
  delta?: EngineView['delta'];
  weekend?: number;
  seats?: readonly CarKey[];
  /** Slots no Participants packet named (no `updatedAt.participants`): no seat (C62). */
  unnamed?: readonly number[];
}): EngineView => {
  const kind = o.kind ?? 'race';
  const view = engineView({
    history: { laps: o.laps ?? [], spans: { [carDriverSpans.machine]: o.spans ?? [] } },
    session: { settings: { raceLength: o.raceLength ?? 'unknown', aiDifficulty: 90 }, link: { season: 1, weekend: o.weekend ?? 7, session: 3 } },
    situation: {
      weekendPhase: kind === 'race' ? { kind: 'race', format: 'grandPrix' } : kind === 'qualifying' ? { kind: 'qualifying', format: 'oneShot', segment: undefined } : { kind: 'practice', format: 'p1', segment: undefined },
      byMachine: { [carDriverSpans.machine]: o.open ?? [] },
    } as EngineView['situation'],
    profiles: known({ snapshot: 'S', association: o.assoc ?? association(), values: o.values }, 0),
    ...(o.outputs !== undefined && { outputs: o.outputs }),
    ...(o.delta !== undefined && { delta: o.delta }),
  });
  const cars = view.live.cars.map((c, slot) => {
    const seat = o.seats?.[slot] ?? seatOf(slot);
    const named = !(o.unnamed ?? []).includes(slot);
    const { participants: _none, ...rest } = c.updatedAt;
    return { ...c, identity: { ...c.identity, teamId: seat.teamId, raceNumber: seat.raceNumber }, updatedAt: named ? { ...rest, participants: 0 } : rest };
  });
  return { ...view, live: { ...view.live, cars }, basis: o.basis === undefined ? undefined : basisOf(o.basis) };
};

/**
 * The driver side of the toy profiles (every member a driver term may name, R45): per driver its push pace `offset`
 * (default 0 ± 0.2 %), its τs (0.2 %, 0.3 %), race mode and difficulty slope; per car its offset; the populations' τs.
 */
export const driverValues = (drivers: readonly ProfileId[], cars: readonly ProfileId[], offset: (d: ProfileId) => { value: number; total: number } = () => ({ value: 0, total: 0.002 })): ProfileValues => {
  const tau = { 'driver-pace.offset.tauRound': learned(0.002, 0), 'driver-pace.offset.tauSession': learned(0.003, 0) };
  return {
    ...Object.fromEntries(
      drivers.map((d) => {
        const o = offset(d);
        return [d, { 'driver-pace.offset': learned(o.value, o.total), ...tau, 'driver-pace.raceMode': learned(0, 0.004), 'driver-pace.difficultySlope': learned(-0.0008, 0.0002) }];
      }),
    ),
    ...Object.fromEntries(cars.map((c) => [c, { 'car-pace.offset': learned(0, 0.001) }])),
    'driver:ai-population': { 'driver-pace.offset': learned(0, 0.004), ...tau, 'session-levels.difficultySlope': learned(-0.0008, 0.0002) },
    'driver:defaults': { 'driver-pace.offset': learned(0, 0.005), ...tau },
    'car:population': { 'car-pace.offset': learned(0, 0.005) },
  };
};

/** Two sets of values merged profile by profile. */
export const merged = (...sets: readonly ProfileValues[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const s of sets) for (const [p, byKey] of Object.entries(s)) out[p] = { ...out[p], ...byKey };
  return out;
};

/** The values of the toy field: T 100 s ± `tTotal` on track 3, τ_W 0.21 % and τ_S 0.44 % of a lap in the track population (math §3). */
export const fieldValues = (o: { t?: number; tTotal?: number; nu?: number; sessions?: { sessionUid: string; weekendId: string }[] } = {}): ProfileValues => ({
  'track:3': { 'session-levels.base': learned(o.t ?? 100_000, o.tTotal ?? 0, { ...(o.nu !== undefined && { nu: o.nu }), ...(o.sessions !== undefined && { sessions: o.sessions }) }) },
  'track:population': {
    'session-levels.base': learned(100_000, 3000),
    'session-levels.base.tauRound': learned(0.0021, 0, { ...(o.nu !== undefined && { nu: o.nu }) }),
    'session-levels.base.tauSession': learned(0.0044, 0, { ...(o.nu !== undefined && { nu: o.nu }) }),
  },
  'driver:ai-population': { 'session-levels.difficultySlope': learned(-0.0008, 0.0002) },
});
