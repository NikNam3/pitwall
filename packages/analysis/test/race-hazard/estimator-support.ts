// Shared by E15's tests (race model Plan 2 E15; math §2.6, §3.2, §8.2; R43, R61, R62, R68; C18, C26, C62a): race
// slices whose session-phase spans hold SC and VSC periods aligned to the leader's laps, the declared values of
// `race-hazard`'s entries as a run snapshot holds them, and the simulated draws `checkEstimator` recovers.
//
// The periods are placed inside whole leader laps (a period over laps a+1 … a+k opens one frame after lap a completes
// and closes one frame before lap a+k completes), so its length is k laps by the laps it touches and, to 0.2 %, by its
// time; the lap records carry the matching SC or VSC share, as step 3 measures it.
import {
  carId,
  known,
  unknown,
  type Association,
  type EntryKey,
  type LapRecord,
  type ProfileId,
  type ProfileValue,
  type RaceLength,
  type SessionKind,
  type Span,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, ProfileValues, SessionSlice } from '@pitwall/engine/readers';
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import type { Rng } from '../../../engine/src/util/rng.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { history, lap, neutralisation } from '../../../../test-support/builders/index.ts';
import { ALL_ENTRIES } from '../../src/index.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';

/** Frames per leader lap and the lap's time: lap n completes on frame n · 100 at n · 90 s. */
export const FRAMES_PER_LAP = 100;
export const LAP_MS = 90_000;
const MS_PER_FRAME = LAP_MS / FRAMES_PER_LAP;

export const SC = 'race-hazard.sc';
export const VSC = 'race-hazard.vsc';
export const SC_LAPS = 'race-hazard.scLaps';
export const VSC_LAPS = 'race-hazard.vscLaps';
/** Q4 A (user, 2026-11-24): one period's scatter around its session's typical duration, the duration's noise scale. */
export const SC_NOISE = 'race-hazard.scLaps.noise';
export const VSC_NOISE = 'race-hazard.vscLaps.noise';

/** The estimator ids (entry-keys §1, last column). */
export const IDS = {
  sc: 'race-hazard.sc',
  vsc: 'race-hazard.vsc',
  scLaps: 'race-hazard.sc-duration',
  vscLaps: 'race-hazard.vsc-duration',
  scNoise: 'race-hazard.sc-duration-noise',
  vscNoise: 'race-hazard.vsc-duration-noise',
} as const;

export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** One SC or VSC period over the leader's laps `fromLap` … `fromLap + laps − 1`; `confirmed` false: never confirmed (C18). */
export type Period = { kind: 'SC' | 'VSC'; fromLap: number; laps: number; confirmed?: boolean };

/** The leader's (car 0's) laps 1 … n, shared between slices of the same length where no period touches them. */
const baseLaps = new Map<number, LapRecord>();
const baseLap = (n: number): LapRecord => {
  let l = baseLaps.get(n);
  if (l === undefined) {
    l = lap({ carId: carId(0), lapNumber: n, lapTimeMs: LAP_MS, frame: (n * FRAMES_PER_LAP) as LapRecord['frame'], completedAt: n * LAP_MS });
    baseLaps.set(n, l);
  }
  return l;
};

/** A period's frames: one after its first lap starts, one before its last lap ends. */
export const framesOf = (p: Pick<Period, 'fromLap' | 'laps'>): { startFrame: number; endFrame: number } => ({
  startFrame: (p.fromLap - 1) * FRAMES_PER_LAP + 1,
  endFrame: (p.fromLap - 1 + p.laps) * FRAMES_PER_LAP - 1,
});

/** A closed `neutralised` span of `session-phase-race` (`neutralisation`'s builder) over frames `[startFrame, endFrame)`. */
export const periodSpan = (kind: 'SC' | 'VSC', startFrame: number, endFrame: number, id: number, confirmed = true): Span =>
  neutralisation({ kind, start: startFrame * MS_PER_FRAME, end: endFrame * MS_PER_FRAME, startFrame, endFrame, id, confirmed });

/** The leader's laps of a race of `n` laps with each span's share on the laps it covers (frames → share of the lap). */
export const lapsWith = (n: number, spans: readonly Span[]): LapRecord[] =>
  Array.from({ length: n }, (_, i) => {
    const number = i + 1;
    const from = i * FRAMES_PER_LAP;
    const to = number * FRAMES_PER_LAP;
    let sc = 0;
    let vsc = 0;
    for (const s of spans) {
      if (s.kind !== 'neutralised') continue;
      const overlap = Math.max(0, Math.min(to, s.endFrame) - Math.max(from, s.startFrame)) / FRAMES_PER_LAP;
      if ((s.detail as { car: string }).car === 'SC') sc += overlap;
      else vsc += overlap;
    }
    return sc === 0 && vsc === 0 ? baseLap(number) : { ...baseLap(number), scShare: sc, vscShare: vsc };
  });

/** The association of a one-car slice on `track`. */
export const assocOn = (track: ProfileId): Association => ({ track, car: ['car:0'], tyre: {}, aiDriver: ['driver:ai:5'], humanDriver: [null] });

/**
 * One session on `track` (default a race of `laps` laps on the race clock), its session-phase spans `spans` (or the
 * periods'), the leader's laps with their shares. `weekend` names its round.
 */
export const raceSlice = (o: {
  uid: string;
  weekend?: string;
  /** Its round (C62; default `round:<weekend id>`). */
  round?: string;
  track: ProfileId;
  laps: number;
  periods?: readonly Period[];
  spans?: readonly Span[];
  kind?: SessionKind;
  raceLength?: RaceLength | 'unknown';
}): DeepReadonly<SessionSlice> => {
  const spans = o.spans ?? (o.periods ?? []).map((p, id) => {
    const f = framesOf(p);
    return periodSpan(p.kind, f.startFrame, f.endFrame, id, p.confirmed ?? true);
  });
  const weekendId = o.weekend ?? `w-${o.uid}`;
  return sliceOf({
    round: o.round ?? `round:${weekendId}`,
    ref: { sessionUid: o.uid, weekendId },
    feedCar: carId(0),
    kind: o.kind ?? 'race',
    startedAt: '2026-11-01T00:00:00Z',
    projection: history({ laps: lapsWith(o.laps, spans), spans: { 'session-phase-race': [...spans] } }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(o.laps, 0), raceLength: o.raceLength ?? 'full' },
    track: unknown('notApplicable'),
    association: assocOn(o.track),
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

/** A session `noData` stands for: a race on `profile`'s track with no laps run (no exposure, no period). */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => raceSlice({ uid: `nodata-${profile}`, track: profile, laps: 0 });

/** Every key of `race-hazard`'s catalogue of estimator `id` (P0's catalogue, the generated τs and per-setting keys included). */
export const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((e) => e.estimator === id).map((e) => e.key);

/**
 * The declared defaults of every `race-hazard` entry as a run snapshot holds them (each-scoped on the population and
 * each of `tracks`, population-scoped on its holder): the values `estimate` reads as prior and read.
 */
export const declaredValues = (tracks: readonly ProfileId[]): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const e of ALL_ENTRIES) {
    if (e.owner !== 'race-hazard' || !('value' in e.declared) || !e.declared.value.known) continue;
    const v = pv(e.declared.value.value, e.declared.spread);
    const holders = e.scope === 'population' ? [e.holder ?? 'track:population'] : ['track:population', ...tracks];
    for (const h of holders) (out[h] ??= {})[e.key] = v;
  }
  return out;
};

/** A standard normal draw (Box–Muller). */
export const normal = (rng: Rng): number => {
  const u = Math.max(rng.next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
};

/** A Poisson draw (Knuth; the means here are small). */
export const poisson = (rng: Rng, mean: number): number => {
  const limit = Math.exp(-mean);
  let k = 0;
  let p = rng.next();
  while (p > limit) {
    k += 1;
    p *= rng.next();
  }
  return k;
};

/** `n` periods of `kind` spread over a race of `laps` laps, each `durations[i]` laps, none overlapping or adjacent. */
export const spreadPeriods = (kind: 'SC' | 'VSC', laps: number, durations: readonly number[]): Period[] => {
  const n = durations.length;
  return durations.map((d, i) => ({ kind, fromLap: Math.floor((i * laps) / n) + 1, laps: d }));
};

export const SIM_TRACKS: readonly ProfileId[] = ['track:1', 'track:2', 'track:3', 'track:4'];
const RACES = 8;
const RACE_LAPS = 50;

/**
 * A rate draw (R43): per track a rate `λ_t = 0.015 · e^{0.3 z}` per lap; per race (each its own round) its session
 * value `θ_s = λ_t · e^{0.25 z_s}` and `Poisson(50 · θ_s)` periods of `kind`, each 2 laps. Plants `λ_t` (`key`) and
 * each race's `θ_s`.
 */
export const simulateRate =
  (key: EntryKey, kind: 'SC' | 'VSC') =>
  (rng: Rng): Simulated => {
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const sessions: DeepReadonly<SessionSlice>[] = [];
    const sessionTruth: Record<ValueRef, number>[] = [];
    let uid = 0;
    for (const track of SIM_TRACKS) {
      const lambda = 0.015 * Math.exp(0.3 * normal(rng));
      truth[track] = { [key]: lambda };
      for (let r = 0; r < RACES; r++) {
        const theta = lambda * Math.exp(0.25 * normal(rng));
        const n = Math.min(poisson(rng, RACE_LAPS * theta), Math.floor(RACE_LAPS / 4));
        sessions.push(raceSlice({ uid: `${track}-r${uid++}`, track, laps: RACE_LAPS, periods: spreadPeriods(kind, RACE_LAPS, Array.from({ length: n }, () => 2)) }));
        sessionTruth.push({ [ref(track, key)]: theta });
      }
    }
    return { truth, sessions, sessionTruth };
  };

/** A track's scatter: offsets −k, 0, +k laps with chances p/2, 1 − p, p/2 (k 1 or 2, p in [0.4, 0.9]); its sd k·√p. */
const scatterOf = (rng: Rng): { k: number; p: number; sd: number } => {
  const k = rng.int(1, 2);
  const p = 0.4 + 0.5 * rng.next();
  return { k, p, sd: k * Math.sqrt(p) };
};

/** One period's duration: `d` moved by `s`'s offsets. */
const drawAround = (rng: Rng, d: number, s: { k: number; p: number }): number => {
  const u = rng.next();
  return u < s.p / 2 ? d - s.k : u < s.p ? d + s.k : d;
};

/** `values` with each track's `key` replaced by a known value (spread `spread`): what a draw's run snapshot holds. */
export const withValues = (values: ProfileValues, key: EntryKey, byTrack: Readonly<Record<ProfileId, number>>, spread = 0.05): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = { ...values };
  for (const [track, x] of Object.entries(byTrack)) out[track] = { ...out[track], [key]: pv(x, spread) };
  return out;
};

/**
 * A duration draw (R62, Q4 A): per track a whole duration `d_t` (SC 3–5 laps, VSC 3–4) and a scatter (`scatterOf`);
 * per race (each its own round) four periods of `kind`, each `d_t` moved by the scatter's offsets (their mean and
 * median `d_t`). Plants `d_t`; the draw's values hold each track's scatter as its learned `noise`, the noise scale the
 * duration estimator reads (Q4 A).
 */
export const simulateDuration =
  (key: EntryKey, noise: EntryKey, kind: 'SC' | 'VSC') =>
  (rng: Rng): Simulated => {
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const sessions: DeepReadonly<SessionSlice>[] = [];
    const scatter: Record<ProfileId, number> = {};
    let uid = 0;
    for (const track of SIM_TRACKS) {
      const d = kind === 'SC' ? rng.int(3, 5) : rng.int(3, 4);
      const s = scatterOf(rng);
      truth[track] = { [key]: d };
      scatter[track] = s.sd;
      for (let r = 0; r < RACES; r++) {
        const durations = Array.from({ length: 4 }, () => drawAround(rng, d, s));
        sessions.push(raceSlice({ uid: `${track}-r${uid++}`, track, laps: RACE_LAPS, periods: spreadPeriods(kind, RACE_LAPS, durations) }));
      }
    }
    return { truth, sessions, values: withValues(declaredValues(SIM_TRACKS), noise, scatter) };
  };

/**
 * A scatter draw (Q4 A; the pattern of σ_stop, math §8.3, R62): per track a whole duration `d_t` (SC 4–6 laps, VSC
 * 3–4) and a scatter (`scatterOf`), its sd planted as `noise`; per race (each its own round) five periods of `kind`,
 * each `d_t` moved by the scatter's offsets.
 */
export const simulateScatter =
  (noise: EntryKey, kind: 'SC' | 'VSC') =>
  (rng: Rng): Simulated => {
    const truth: Record<ProfileId, Record<EntryKey, number>> = {};
    const sessions: DeepReadonly<SessionSlice>[] = [];
    let uid = 0;
    for (const track of SIM_TRACKS) {
      const d = kind === 'SC' ? rng.int(4, 6) : rng.int(3, 4);
      const s = scatterOf(rng);
      truth[track] = { [noise]: s.sd };
      for (let r = 0; r < RACES; r++) {
        const durations = Array.from({ length: 5 }, () => drawAround(rng, d, s));
        sessions.push(raceSlice({ uid: `${track}-r${uid++}`, track, laps: RACE_LAPS, periods: spreadPeriods(kind, RACE_LAPS, durations) }));
      }
    }
    return { truth, sessions };
  };

/** The estimator of `RACE_HAZARD_ESTIMATORS` with id `id`. */
export const pick = (estimators: readonly Estimator<unknown>[] | undefined, id: string): Estimator<unknown> => {
  const e = estimators?.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in RACE_HAZARD_ESTIMATORS`);
  return e;
};
