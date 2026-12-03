// What `incident-rates` measures in one session (race model Plan 2 E16; math §2.6, §2.7; design §11; C26, C39, C43,
// C62c): per profile the session's roles name, its retirements and its big mistakes over the laps it drove, and the
// sizes of its big mistakes. A lap, a mini-sector and a retirement describe the frame that ends them (C26), so each
// belongs to the driver role whose frames hold the frame before it (the slice's role frames, from `roleFramesOf`,
// C39). An unassigned human role is driver defaults' (C62c). Big mistakes come from F6's one detector (C43): a big
// own or contact loss (over F6's `bigLossMs`); consecutive big mini-sectors of one lap are one event, its size their
// sum; the exposure is the measured (not neutralised) mini-sectors over the lap's count (supervisor rulings Q1, Q2).
// Only a race teaches these entries (`teaches: ['race']`); another session concerns its profiles with no data.
import {
  carStatusSpans,
  currentLaps,
  MINI_SECTORS,
  type CarId,
  type FrameNumber,
  type LapRecord,
  type MiniSectorLoss,
  type MistakesOutput,
  type ProfileId,
  type SessionRef,
  type Span,
} from '@pitwall/domain';
import { spansOverlapping, type DeepReadonly, type EngineView, type EstimatorCtx, type FrameRange, type SessionSlice } from '@pitwall/engine/readers';
import { mistakesCalculator } from '../mistakes/calculator.ts';
import { rowOf } from './behaviour.ts';

/** Events over exposure (laps driven). */
export type Counts = { events: number; exposure: number };

/** One session's counts per profile its roles name (zero exposure: named, no data), with its round (`SessionSlice.round`, C62) and age weight (1 when measured). */
export type SessionCounts = { ref: SessionRef; round: string; weight: number; byProfile: Readonly<Record<ProfileId, Counts>> };

/** One session's big-mistake sizes (ms) per profile its roles name, with its round (`SessionSlice.round`, C62) and age weight. */
export type SessionSizes = { ref: SessionRef; round: string; weight: number; byProfile: Readonly<Record<ProfileId, readonly number[]>> };

/** The session phase sub-machine of a race: its `finished` span opens at the chequered flag. */
const SESSION_PHASE_RACE = 'session-phase-race';

/** Driver defaults: what an unassigned human role reads and teaches (C62c). */
const DRIVER_DEFAULTS: ProfileId = 'driver:defaults';

const covers = (r: DeepReadonly<FrameRange>, frame: number): boolean => r.from <= frame && (r.to === undefined || frame < r.to);

/** Per car slot, which driver role's profile drove up to a frame (the frame before it, C26). */
export type RoleIndex = (car: CarId, frame: FrameNumber) => ProfileId | null;

/** The profile whose role drove `car` up to `frame` in `slice`: its AI's or its human's (unassigned: driver defaults); null where no role's frames hold it. */
export function roleIndex(slice: DeepReadonly<SessionSlice>): RoleIndex {
  const byCar = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  return (car, frame) => {
    const r = byCar.get(car);
    if (r === undefined) return null;
    const before = frame - 1;
    if (r.ai.some((x) => covers(x, before))) return slice.association.aiDriver[car] ?? null;
    if (r.human.some((x) => covers(x, before))) return slice.association.humanDriver[car] ?? DRIVER_DEFAULTS;
    return null;
  };
}

/** Every profile the slice's roles name (the AI and the assigned human roles). */
export function namedProfiles(slice: DeepReadonly<SessionSlice>): ProfileId[] {
  const named = new Set<ProfileId>();
  for (const p of slice.association.aiDriver) if (p !== null) named.add(p);
  for (const p of slice.association.humanDriver) if (p !== null) named.add(p);
  return [...named];
}

const zeroCounts = (slice: DeepReadonly<SessionSlice>): Record<ProfileId, Counts> => Object.fromEntries(namedProfiles(slice).map((p) => [p, { events: 0, exposure: 0 }]));

/**
 * Whether a frame lies at or after the race's chequered flag: a `finished` session phase (by its row) covers a frame up
 * to and including it (C26: membership from the projection module's range query); none before the finish.
 */
const afterFinishOf = (slice: DeepReadonly<SessionSlice>): ((frame: number) => boolean) => {
  const finished = (slice.projection.spans[SESSION_PHASE_RACE] ?? []).filter((s) => rowOf(SESSION_PHASE_RACE, s.kind).finish === true);
  const only = { history: { spans: { [SESSION_PHASE_RACE]: finished } } };
  return (frame) => spansOverlapping(only, Number.NEGATIVE_INFINITY, frame + 1, SESSION_PHASE_RACE).length > 0;
};

/**
 * Retirements over laps driven (math §2.6; design §11): each completed lap is one lap of exposure of the role that
 * drove it; a confirmed retired span (C18) opening before the chequered flag is one retirement of the role driving
 * then, its lap one more lap of exposure (a retired span opening after the finish is no retirement). Closed spans only
 * (C28): a live retirement enters once its span closes (supervisor ruling Q3).
 */
export function measureRetirements(slice: DeepReadonly<SessionSlice>): SessionCounts {
  const byProfile = zeroCounts(slice);
  const out: SessionCounts = { ref: slice.ref, round: slice.round, weight: 1, byProfile };
  if (slice.kind !== 'race') return out;
  const roleOf = roleIndex(slice);
  const add = (profile: ProfileId | null, events: number, exposure: number): void => {
    if (profile === null) return;
    const c = (byProfile[profile] ??= { events: 0, exposure: 0 });
    c.events += events;
    c.exposure += exposure;
  };
  for (const lap of currentLaps(slice.projection.laps as readonly LapRecord[])) add(roleOf(lap.carId, lap.frame), 0, 1);
  const afterFinish = afterFinishOf(slice);
  for (const span of (slice.projection.spans[carStatusSpans.machine] ?? []) as readonly DeepReadonly<Span>[]) {
    if (rowOf(carStatusSpans.machine, span.kind).retirement !== true || !span.confirmed || span.carId === undefined) continue;
    if (afterFinish(span.startFrame)) continue;
    add(roleOf(span.carId, span.startFrame), 1, 1);
  }
  return out;
}

/** Whether F6's loss counts as a big mistake (ruling Q1): a big own or contact loss. */
const isBigMistake = (kind: string, big: boolean): boolean => big && (kind === 'own' || kind === 'contact');

/** A session's big mistakes from F6's output (`mistakes`): per profile its counts over laps driven and its sizes. */
export type MistakeSummary = { counts: SessionCounts; sizes: SessionSizes };

/**
 * The one summary of F6's output over a slice (C43): what `measure` takes from F6's fold over the slice and what the
 * live statistic takes from `mistakes`' output. Per profile: its measured mini-sectors (every entry but a neutralised
 * one) over `MINI_SECTORS` as laps driven; each run of consecutive big own or contact mini-sectors of one lap and one
 * role one event, its size their sum.
 */
export function summariseMistakes(out: DeepReadonly<MistakesOutput>, slice: DeepReadonly<SessionSlice>): MistakeSummary {
  const segments = new Map<ProfileId, number>(namedProfiles(slice).map((p) => [p, 0]));
  const events = new Map<ProfileId, number[]>(namedProfiles(slice).map((p) => [p, []]));
  const result = (): MistakeSummary => ({
    counts: { ref: slice.ref, round: slice.round, weight: 1, byProfile: Object.fromEntries([...segments].map(([p, n]) => [p, { events: (events.get(p) ?? []).length, exposure: n / MINI_SECTORS }])) },
    sizes: { ref: slice.ref, round: slice.round, weight: 1, byProfile: Object.fromEntries(events) },
  });
  if (slice.kind !== 'race') return result();
  const byCar = new Map(slice.roleFrames.map((r) => [r.car as number, r]));
  out.byCar.forEach((entries, car) => {
    const frames = byCar.get(car);
    if (frames === undefined || entries.length === 0) return;
    // the car's role stretches in frame order, each with its profile (an entry's frame is its end crossing's, C26)
    const stretches = [
      ...frames.ai.map((r) => ({ from: r.from as number, to: r.to ?? Number.POSITIVE_INFINITY, profile: slice.association.aiDriver[car] ?? null })),
      ...frames.human.map((r) => ({ from: r.from as number, to: r.to ?? Number.POSITIVE_INFINITY, profile: slice.association.humanDriver[car] ?? DRIVER_DEFAULTS })),
    ].sort((a, b) => a.from - b.from);
    // the run of big mini-sectors open now: its lap, its last segment, its size (no run: lap −1)
    let runLap = -1;
    let runSegment = -1;
    let runSize = 0;
    let sizes: number[] = [];
    const n = entries.length;
    let i = 0;
    for (const s of stretches) {
      // the entries whose frame before lies in this stretch, in frame order
      while (i < n && (entries[i] as DeepReadonly<MiniSectorLoss>).frame - 1 < s.from) i++;
      const profile = s.profile;
      if (profile !== null) {
        if (!events.has(profile)) events.set(profile, []);
        sizes = events.get(profile) as number[];
      }
      let measured = 0;
      for (; i < n; i++) {
        const e = entries[i] as DeepReadonly<MiniSectorLoss>;
        if (e.frame - 1 >= s.to) break;
        if (profile === null) continue;
        const kind = e.kind;
        if (kind === 'neutralised') {
          if (runLap >= 0) sizes.push(runSize);
          runLap = -1;
          continue;
        }
        measured += 1;
        if (!isBigMistake(kind, e.big)) {
          if (runLap >= 0) sizes.push(runSize);
          runLap = -1;
        } else if (runLap === e.lap && runSegment === e.segment - 1) {
          runSize += e.lossMs;
          runSegment = e.segment;
        } else {
          if (runLap >= 0) sizes.push(runSize);
          runLap = e.lap;
          runSegment = e.segment;
          runSize = e.lossMs;
        }
      }
      if (runLap >= 0) sizes.push(runSize);
      runLap = -1;
      if (profile !== null && measured > 0) segments.set(profile, (segments.get(profile) ?? 0) + measured);
    }
  });
  return result();
}

/** F6's output over a stored or live slice: its fold over the slice's projection with the run's config (C43: one detector). */
export function mistakesOf(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx): MistakesOutput {
  // a slice holds no open span (C28): the fold and its output read the projection and the config alone
  const view = { history: slice.projection, config: ctx.config, situation: { byMachine: {} } } as unknown as EngineView;
  return mistakesCalculator.output(mistakesCalculator.init(view), view);
}
