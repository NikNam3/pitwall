// `pit-loss`'s estimators (race model Plan 2 Task E2; design §8, math §2.4, §3.2, §4.3, §8.1; R35, R41, R41a, R44, R52,
// R61–R65, R71; C31, C62a): `lane-loss-green|vsc|sc` (a track's lane loss per condition: F7's stretch against the field
// over routine stops only, per M3's `stopCondition`), `in-lap-share-noise` (one stop's scatter of its in-lap share around
// its session's share, round 2 ruling Q1 A) and `in-lap-share` (the stretch's part before the timing line over the lane
// loss). Each a track's term with its own level (kind 1, the field's; R62 for the share and its noise).
//
// The chain: the lane losses (reading the stopping drivers' σ_stop), then the share noise (reading the lane losses: a
// stop's share divides by its condition's), then the share (reading both).
//
// One statistic for all five (`measure`, quick: per race its track and its routine stops' raw stretch values with the
// stopping driver, no read value, C31; each stop's box from `stopClasses`, C43). `estimate`, per estimator:
// 1. per track and session its own observation (`observe`'s θ_s, on the level's scale: the entry's unit for the lane
//    losses and the share, logs for the share noise, `levelUnit`), pooled across sessions through `perSessionPooled`
//    with each track's round and session τ from `profileTaus`, pulled toward the track population's (R61);
// 2. the track population's value from its tracks' data-only values (a normal–normal mean with the learned between
//    spread `<key>.tauBetween`), shrunk toward its declared default (the population is a root);
// 3. each track's value pulled toward the population's through `tShrink` (Student-t, R65); a track the session names
//    without data of its own is exactly its parent ± its between spread (C86), its τs the population's (R61).
//
// The observations: the lane loss is the robust centre of the session's routine stops of its condition, each stop's
// Huber cutoff k · σ_stop from its stopping driver's learned σ_stop (R71), with its sensitivity to each σ_stop. A stop's
// share is its part before the line (less its stationary time when its box lies before the line, ruling Q2) over the
// track's learned lane loss of its condition (R44); the share noise is the robust spread of a session's shares around
// their own centre (a session with one stop gives none); the in-lap share is the Huber centre of a session's shares,
// its cutoff k · σ_share and its variance σ_share² / n_eff from the track's learned share noise (never the session's own
// scatter), with its sensitivities to σ_share and to the lane losses.
import {
  carActivityRaceSpans,
  known,
  type CarId,
  type EntryDeclaration,
  type EntryKey,
  type ProfileId,
  type ProfileValue,
  type SessionRef,
  type ValueRef,
} from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { perSessionPooled, profileTaus, shrink, tauPosterior, tShrink, type TauPosterior, type TauPrior } from '../shared/estimation/index.ts';
import { stopStretches } from '../shared/pit-stretch/index.ts';
import { stopClasses, stopCondition, type StopCondition } from '../shared/slices/index.ts';
import { PIT_LOSS_BEHAVIOUR } from './behaviour.ts';

// ---------------------------------------------------------------------------------------------------------------------
// Keys and ids

const CONDITIONS: readonly StopCondition[] = ['green', 'vsc', 'sc'];
const laneKey = (c: StopCondition): EntryKey => `pit-loss.laneMs.${c}`;
const laneId = (c: StopCondition): string => `pit-loss.lane-loss-${c}`;
const SHARE_KEY = 'pit-loss.inLapShare';
const SHARE_ID = 'pit-loss.in-lap-share';
const SHARE_NOISE_KEY = 'pit-loss.inLapShare.noise';
const SHARE_NOISE_ID = 'pit-loss.in-lap-share-noise';

const NOISE_MS = 'pit-stop.noiseMs';
const STOP_NOISE = 'pit-stop.stop-noise';

const TRACK_POPULATION = 'track:population';
const AI_POPULATION = 'driver:ai-population';
const DRIVER_DEFAULTS = 'driver:defaults';

const ACTIVITY = carActivityRaceSpans.machine;
/** The car-activity-race kinds whose spans are box stops (`PIT_LOSS_BEHAVIOUR`, C44). */
const isBoxStop = (kind: string): boolean => PIT_LOSS_BEHAVIOUR[ACTIVITY]?.[kind]?.boxStop ?? false;

// ---------------------------------------------------------------------------------------------------------------------
// The statistic

/** One routine stop's raw stretch values: its condition, its lane loss, its part before the line (stationary time out), the driver whose σ_stop sets its cutoff. */
type StopValues = { condition: StopCondition; laneMs: number; inLapMs: number | null; driver: ProfileId };

/** One race: its ref, its round (its weekend id), its age weight, its track and its routine stops. */
type SessionStops = { ref: SessionRef; round: string; weight: number; track: ProfileId; stops: readonly StopValues[] };

/** The statistic: the sessions in the order combined (raw values: mergeable where a median is not, math §8.2). */
export type PitLossStat = readonly SessionStops[];

/** Whether `frame` lies in one of `ranges` (`[from, to)`, an open range without `to`, C26). */
const inRanges = (frame: number, ranges: DeepReadonly<SessionSlice>['roleFrames'][number]['ai']): boolean => ranges.some((r) => r.from <= frame && (r.to === undefined || frame < r.to));

/**
 * The driver whose σ_stop sets a stop's cutoff (R71): the role driving its car at the frame the stop describes (its pit
 * exit, C26) as the association names it; an unassigned human role reads driver defaults (C62c), an AI role without a
 * profile its population. None when no role drove the car then.
 */
function stopperOf(slice: DeepReadonly<SessionSlice>, car: CarId, frame: number): ProfileId | null {
  const frames = slice.roleFrames.find((r) => r.car === car);
  if (frames === undefined) return null;
  if (inRanges(frame, frames.ai)) return slice.association.aiDriver[car] ?? AI_POPULATION;
  if (inRanges(frame, frames.human)) return slice.association.humanDriver[car] ?? DRIVER_DEFAULTS;
  return null;
}

/**
 * One race's routine stops (R41, R41a, R52; L1's `stopClasses`: no penalty served, no repair, not a double stack's
 * second car, realism-hidden damage routine, unknown damage never), each with F7's stretch over the field, its condition
 * from its in-lap and out-lap (M3's `stopCondition`) and its stopping driver. A stop F7 cannot measure, or with no role
 * driving its car, has no values. Only races teach these entries (`teaches: ['race']`).
 */
function measureStops(slice: DeepReadonly<SessionSlice>): PitLossStat {
  if (slice.kind !== 'race') return [];
  const a = slice.association;
  const projection = slice.projection;
  // the teams by car profile: a double stack is two cars of one team
  const teams = new Map<ProfileId, number>();
  const teamOf = (car: CarId): number | null => {
    const p = a.car[car];
    if (p === null || p === undefined) return null;
    if (!teams.has(p)) teams.set(p, teams.size);
    return teams.get(p) as number;
  };
  // `stopClasses` and `stopCondition` read of the laps only each stop's in-lap and out-lap, of the spans only the
  // box-stop spans: they get those alone (every version of each lap, so `currentLaps` resolves them as over the whole list)
  // (a typed table by car and lap number: one cheap look per lap of a long race)
  let maxCar = 0;
  let maxLap = 0;
  for (const s of projection.pitStops) {
    maxCar = Math.max(maxCar, s.carId);
    maxLap = Math.max(maxLap, s.lap + 1);
  }
  const stride = maxLap + 1;
  const stopLaps = new Uint8Array((maxCar + 1) * stride);
  for (const s of projection.pitStops) {
    stopLaps[s.carId * stride + s.lap] = 1;
    stopLaps[s.carId * stride + s.lap + 1] = 1;
  }
  // one pass over the laps: each stop's in-lap and out-lap; and the laps F7's pace ratios can ask for (those before the
  // last in-lap: it reads no other, so the stretches are those over every lap)
  const ownLaps: (typeof projection.laps)[number][] = [];
  const earlyLaps: (typeof projection.laps)[number][] = [];
  const lastInLap = maxLap - 1;
  for (const l of projection.laps) {
    if (l.lapNumber < lastInLap) earlyLaps.push(l);
    if (l.carId <= maxCar && l.lapNumber <= maxLap && stopLaps[l.carId * stride + l.lapNumber] === 1) ownLaps.push(l);
  }
  const boxes = (projection.spans[ACTIVITY] ?? []).filter((s) => isBoxStop(s.kind));
  const source = { history: { ...projection, laps: ownLaps, spans: { [ACTIVITY]: boxes } } };
  const classes = stopClasses(source, teamOf);
  const routine = classes.routine;
  // each stop's box from `stopClasses` (its one owner, C43): the frame it closed on, by stop key `carId/lap`
  const boxEnds = new Map<string, number>();
  for (const stop of routine) {
    const box = classes.boxes.get(stop);
    if (box !== undefined) boxEnds.set(`${stop.carId}/${stop.lap}`, box.endFrame);
  }
  // F7 takes each lap number's current laps itself, only those its pace ratios read (C25)
  const stretches = routine.length === 0 ? new Map<string, never>() : stopStretches(routine, projection.crossings, earlyLaps, boxEnds);
  // `stopCondition` reads of the laps only the stop's own in-lap and out-lap: each stop gets every version of those two
  // (in log order, so `currentLaps` resolves them as over the whole list)
  const lapsOfCar = new Map<CarId, (typeof ownLaps)[number][]>();
  for (const l of ownLaps) {
    const list = lapsOfCar.get(l.carId);
    if (list === undefined) lapsOfCar.set(l.carId, [l]);
    else list.push(l);
  }
  const stops: StopValues[] = [];
  for (const stop of routine) {
    const s = stretches.get(`${stop.carId}/${stop.lap}`);
    const driver = stopperOf(slice, stop.carId, stop.frame);
    if (s === undefined || driver === null) continue;
    const inLapMs = s.inLapMs === undefined ? null : s.boxBeforeLine === true ? s.inLapMs - stop.stationaryTimeMs : s.inLapMs;
    const own = (lapsOfCar.get(stop.carId) ?? []).filter((l) => l.lapNumber === stop.lap || l.lapNumber === stop.lap + 1);
    stops.push({ condition: stopCondition(stop, own), laneMs: s.laneMs, inLapMs, driver });
  }
  return [{ ref: { sessionUid: slice.ref.sessionUid, weekendId: slice.ref.weekendId }, round: slice.ref.weekendId, weight: 1, track: a.track, stops }];
}

/** The statistic's algebra (math §8.1): concatenation; `subtract` removes the last sessions; `discount` scales each session's age weight. */
const combine = (a: PitLossStat, b: PitLossStat): PitLossStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]);
const sameSession = (a: SessionStops, b: SessionStops): boolean => JSON.stringify(a) === JSON.stringify(b);
const subtract = (a: PitLossStat, b: PitLossStat): PitLossStat => {
  if (b.length === 0) return a;
  if (b.length > a.length) throw new Error('pit-loss: subtracting more sessions than the statistic holds');
  const head = a.slice(0, a.length - b.length);
  a.slice(a.length - b.length).forEach((s, i) => {
    if (!sameSession(s, b[i] as SessionStops)) throw new Error('pit-loss: subtracting a session that is not the last ones combined');
  });
  return head;
};
const discount = (s: PitLossStat, factor: number): PitLossStat => (factor === 1 ? s : s.map((x) => ({ ...x, weight: x.weight * factor })));

// ---------------------------------------------------------------------------------------------------------------------
// The sessions' own observations

/** A session's own value of one entry for its track (in the entry's unit, review F2), or none. */
type Own = { value: number; variance: number; df: number; sensitivities: Record<ValueRef, number> };

const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** A learned value the estimator reads: it always exists (R33, R63: learning saves one without data as its parent ± spread; a run's snapshot holds every key). */
const readNumber = (profile: ProfileId, key: EntryKey, read: ReadValue): { x: number; df: number } => {
  const v = read(profile, key);
  const x = numberOf(v);
  if (v === undefined || x === undefined) throw new Error(`pit-loss: no learned ${key} for ${profile}`);
  return { x, df: v.df };
};

/** Huber's tuning constant (95 % efficiency at the normal), as `robust`'s. */
const HUBER_K = 1.345;
const MAX_ITERATIONS = 200;

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

/**
 * The Huber centre of a session's lane losses `xs`, each with its own cutoff `c_i = k · σ_i` from its stopping driver's
 * σ_stop (R71): the root of Σ ψ_{c_i}(x_i − μ) = 0, found by reweighting from the median and then solved exactly for its
 * split into stops inside and outside their cutoffs, μ = (Σ_in x_i + Σ_out sign_i · c_i) / n_in. Its variance
 * Σ h_i σ_i² / (Σ h_i)² with the Huber weights h_i = min(1, c_i / |x_i − μ|) (σ² / n_eff for one σ, as `pit-stop`'s
 * stop time); its sensitivity to σ_j (math §8.1) from the estimating equation: k · sign_j / n_in for a stop outside its
 * cutoff, none inside.
 */
function centreOf(xs: readonly number[], sigmas: readonly number[]): { value: number; variance: number; dSigma: number[] } {
  const n = xs.length;
  const c = sigmas.map((s) => HUBER_K * s);
  let mu = median(xs);
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    let sw = 0;
    let swx = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.abs((xs[i] as number) - mu);
      const w = d <= (c[i] as number) ? 1 : (c[i] as number) / d;
      sw += w;
      swx += w * (xs[i] as number);
    }
    const next = swx / sw;
    const moved = Math.abs(next - mu);
    mu = next;
    if (moved <= 1e-12 * (1 + Math.abs(mu))) break;
  }
  // the exact root for the split the reweighting found (repeated while the split moves)
  let inside: boolean[] = [];
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    inside = xs.map((x, i) => Math.abs(x - mu) <= (c[i] as number));
    let nIn = 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if (inside[i] === true) {
        nIn += 1;
        sum += xs[i] as number;
      } else sum += Math.sign((xs[i] as number) - mu) * (c[i] as number);
    }
    if (nIn === 0) break;
    const next = sum / nIn;
    const same = xs.every((x, i) => (Math.abs(x - next) <= (c[i] as number)) === inside[i]);
    mu = next;
    if (same) break;
  }
  const nIn = inside.filter(Boolean).length;
  let sh = 0;
  let shs = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs((xs[i] as number) - mu);
    const h = d <= (c[i] as number) ? 1 : (c[i] as number) / d;
    sh += h;
    shs += h * (sigmas[i] as number) ** 2;
  }
  const dSigma = xs.map((x, i) => (inside[i] === true || nIn === 0 ? 0 : (HUBER_K * Math.sign(x - mu)) / nIn));
  return { value: mu, variance: shs / (sh * sh), dSigma };
}

type Spec = {
  id: string;
  key: EntryKey;
  isolatedBy: string;
  reads: readonly string[];
  /** The session's own observation for its track (`read`: the learned values it applies), or none. */
  own(s: SessionStops, read: ReadValue): Own | null;
  /** Every learned value `own` reads for this session. */
  readRefs(s: SessionStops): ValueRef[];
};

/** A lane loss's session observation: the robust centre of the session's routine stops of condition `c` (R71). */
const laneOwn = (c: StopCondition) => (s: SessionStops, read: ReadValue): Own | null => {
  const stops = s.stops.filter((x) => x.condition === c);
  if (stops.length === 0) return null;
  const noise = stops.map((x) => readNumber(x.driver, NOISE_MS, read));
  const r = centreOf(
    stops.map((x) => x.laneMs),
    noise.map((x) => x.x),
  );
  const sensitivities: Record<ValueRef, number> = {};
  stops.forEach((x, i) => {
    const d = r.dSigma[i] as number;
    if (d === 0) return;
    const ref = refOf(x.driver, NOISE_MS);
    sensitivities[ref] = (sensitivities[ref] ?? 0) + d;
  });
  return { value: r.value, variance: r.variance, df: Math.min(...noise.map((x) => x.df)), sensitivities };
};

/** A session's routine stops with a part before the line, each with its share: that part over the track's learned lane loss of its condition (R44). */
type Shares = { stops: readonly StopValues[]; lanes: ReadonlyMap<StopCondition, number>; shares: readonly number[] };

const sharesOf = (s: SessionStops, read: ReadValue): Shares => {
  const stops = s.stops.filter((x) => x.inLapMs !== null);
  const lanes = new Map<StopCondition, number>();
  for (const x of stops) if (!lanes.has(x.condition)) lanes.set(x.condition, readNumber(s.track, laneKey(x.condition), read).x);
  return { stops, lanes, shares: stops.map((x) => (x.inLapMs as number) / (lanes.get(x.condition) as number)) };
};

/**
 * The in-lap share's session observation (ruling Q1 A): the Huber centre of the session's shares, each stop's cutoff
 * k · σ_share from the track's learned share noise; its variance σ_share² / n_eff (σ_share² / n with every stop inside
 * its cutoff), never the session's own scatter; its sensitivity to σ_share from the estimating equation (none while no
 * stop lies beyond its cutoff) and to each lane loss through the stops inside their cutoffs (dμ/dL = Σ_in dx_i/dL / n_in).
 */
const shareOwn = (s: SessionStops, read: ReadValue): Own | null => {
  const { stops, lanes, shares } = sharesOf(s, read);
  if (shares.length === 0) return null;
  const noise = readNumber(s.track, SHARE_NOISE_KEY, read);
  const r = centreOf(
    shares,
    shares.map(() => noise.x),
  );
  const c = HUBER_K * noise.x;
  const inside = shares.map((x) => Math.abs(x - r.value) <= c);
  const nIn = inside.filter(Boolean).length;
  const sensitivities: Record<ValueRef, number> = {};
  const dSigma = r.dSigma.reduce((sum, d) => sum + d, 0);
  if (dSigma !== 0) sensitivities[refOf(s.track, SHARE_NOISE_KEY)] = dSigma;
  if (nIn > 0) {
    stops.forEach((x, i) => {
      if (inside[i] !== true) return;
      const ref = refOf(s.track, laneKey(x.condition));
      sensitivities[ref] = (sensitivities[ref] ?? 0) - (shares[i] as number) / (lanes.get(x.condition) as number) / nIn;
    });
  }
  return { value: r.value, variance: r.variance, df: noise.df, sensitivities };
};

/**
 * Huber's proposal 2 at the normal, χ(z) = min(z², k²) − β: `beta` = E[min(Z², k²)] (its consistency factor) and
 * `variance` = E[χ²] / E[Z χ′(Z)]², the asymptotic variance of σ̂ / σ times n (as `pit-stop`'s σ_stop).
 */
const HUBER_SCALE = (() => {
  const k = HUBER_K;
  const phi = Math.exp(-0.5 * k * k) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + erf(k / Math.SQRT2));
  const inside = 2 * cdf - 1;
  const tail = 2 * (1 - cdf);
  const m2 = inside - 2 * k * phi;
  const m4 = 3 * inside - 2 * phi * (k ** 3 + 3 * k);
  const beta = m2 + k * k * tail;
  const chi2 = m4 + k ** 4 * tail - beta * beta;
  return { beta, variance: chi2 / (2 * m2) ** 2 };
})();

function erf(x: number): number {
  let sum = x;
  let term = x;
  for (let n = 1; n < 200; n++) {
    term *= (-x * x) / n;
    const add = term / (2 * n + 1);
    sum += add;
    if (Math.abs(add) < 1e-17) break;
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

/** MAD → σ at the normal. */
const MAD_SD = 1.482602218505602;

/**
 * The spread of `xs` around their own robust centre: Huber's proposal 2 (location and scale together, ψ clipped at k),
 * started from the median and the MAD; 0 when they show no spread (fewer than two, or all equal).
 */
function spreadOf(xs: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  let centre = median(xs);
  let scale = MAD_SD * median(xs.map((x) => Math.abs(x - centre)));
  if (!(scale > 0)) return 0;
  for (let it = 0; it < MAX_ITERATIONS; it++) {
    const c = HUBER_K * scale;
    let sw = 0;
    let swx = 0;
    let ss = 0;
    for (const x of xs) {
      const r = x - centre;
      const a = Math.abs(r);
      const w = a <= c ? 1 : c / a;
      sw += w;
      swx += w * x;
      ss += Math.min(r * r, c * c);
    }
    const nextCentre = swx / sw;
    const nextScale = Math.sqrt(ss / ((n - 1) * HUBER_SCALE.beta));
    const moved = Math.abs(nextCentre - centre) + Math.abs(nextScale - scale);
    centre = nextCentre;
    scale = nextScale;
    if (moved <= 1e-12 * (1 + Math.abs(centre))) break;
  }
  return scale;
}

/**
 * The share noise's session observation (ruling Q1 A): the spread of the session's shares around their own robust centre
 * (so around the session's own share, never another's); a session with one stop gives none. Its variance proposal 2's
 * sampling variance, n − 1 for the centre it is taken around; its sensitivity to each lane loss a central secant (the
 * spread scales as 1 / L with the shares of one condition).
 */
const shareNoiseOwn = (s: SessionStops, read: ReadValue): Own | null => {
  const { stops, lanes, shares } = sharesOf(s, read);
  const n = shares.length;
  const spread = spreadOf(shares);
  if (!(spread > 0)) return null;
  const sensitivities: Record<ValueRef, number> = {};
  for (const [c, lane] of lanes) {
    const h = 1e-6 * lane;
    const at = (by: number): number => spreadOf(stops.map((x, i) => (x.condition === c ? ((x.inLapMs as number) / (lane + by)) : (shares[i] as number))));
    sensitivities[refOf(s.track, laneKey(c))] = (at(h) - at(-h)) / (2 * h);
  }
  return { value: spread, variance: (HUBER_SCALE.variance * spread * spread) / (n - 1), df: n - 1, sensitivities };
};

const SPECS: readonly Spec[] = [
  ...CONDITIONS.map(
    (c): Spec => ({
      id: laneId(c),
      key: laneKey(c),
      isolatedBy: `F7's stretch against the field (the stopping car's time between the mini-sector boundaries around its pit lane less the field's over them, scaled by its pace ratio, less its stationary time) over a race's routine stops of condition ${c} (by the in-lap and out-lap; no penalty served, no repair, not a double stack's second car; realism-hidden damage routine, R41, R41a, R52), its robust centre per session with each stop's cutoff from its driver's learned σ_stop (R71)`,
      reads: [STOP_NOISE],
      own: laneOwn(c),
      readRefs: (s) => [...new Set(s.stops.filter((x) => x.condition === c).map((x) => refOf(x.driver, NOISE_MS)))],
    }),
  ),
  {
    id: SHARE_NOISE_ID,
    key: SHARE_NOISE_KEY,
    isolatedBy: "one routine stop's in-lap share (the part of F7's stretch before the timing line, less the stationary time where the box lies before the line, over the track's learned lane loss of its condition) around its session's own share: the robust spread of a race's shares (Huber's proposal 2); a session with one stop gives none",
    reads: CONDITIONS.map(laneId),
    own: shareNoiseOwn,
    readRefs: (s) => [...new Set(s.stops.filter((x) => x.inLapMs !== null).map((x) => refOf(s.track, laneKey(x.condition))))],
  },
  {
    id: SHARE_ID,
    key: SHARE_KEY,
    isolatedBy: "the part of F7's stretch before the timing line (less the stationary time where the box lies before the line) over the track's learned lane loss of the stop's condition, over a race's routine stops, its robust centre per session with its cutoff from the track's learned share noise",
    reads: [...CONDITIONS.map(laneId), SHARE_NOISE_ID],
    own: shareOwn,
    readRefs: (s) => [...new Set([...s.stops.filter((x) => x.inLapMs !== null).map((x) => refOf(s.track, laneKey(x.condition))), refOf(s.track, SHARE_NOISE_KEY)])],
  },
];

// ---------------------------------------------------------------------------------------------------------------------
// The estimate

/** A positive value ± spread as a log-normal prior on it. */
const logPrior = (v: DeepReadonly<ProfileValue> | undefined, fallback: { value: number; spread: number }): TauPrior => {
  const value = numberOf(v) ?? fallback.value;
  const spread = v === undefined ? fallback.spread : v.total;
  // numerics only: a log-normal needs a positive sd
  return { logMean: Math.log(value), logSd: Math.max(Math.sqrt(Math.log1p((spread / value) ** 2)), 1e-3) };
};

/** A τ posterior as a log-normal prior (its median and central 95 % interval). */
const fromPosterior = (p: TauPosterior): TauPrior => ({ logMean: Math.log(p.median), logSd: Math.max((Math.log(p.hi) - Math.log(p.lo)) / (2 * 1.959963984540054), 1e-6) });

const declaredOf = (key: EntryKey): { value: number; spread: number } => {
  const d: EntryDeclaration | undefined = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`pit-loss: ${key} has no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

/** The root's prior of `key` on the track population: its declared default, a file's as the snapshot resolved it (`prior`). */
const rootOf = (key: EntryKey, prior: ReadValue): { value: number; spread: number } => {
  const d = entryOf(key);
  if (d !== undefined && 'value' in d.declared) return declaredOf(key);
  const v = prior(TRACK_POPULATION, key);
  const x = numberOf(v);
  if (v === undefined || x === undefined) throw new Error(`pit-loss: no ${key} of ${TRACK_POPULATION} from its track file`);
  return { value: x, spread: v.total };
};

/** One session of one track: `y ± √v`, its age weight and its round. */
type Group = { y: number; v: number; a: number; round: string };

/**
 * The normal nested marginal of one track's sessions, `y_i = μ + u_round + u_session + e_i`, μ flat and integrated out
 * (as `pooled`'s, at ν = ∞), an age weight `a` multiplying each session's precision: what `profileTaus` grids.
 */
const nestedLogLik = (groups: readonly Group[]): ((lr: number, ls: number) => number) => {
  const rounds = new Map<string, Group[]>();
  for (const g of groups) rounds.set(g.round, [...(rounds.get(g.round) ?? []), g]);
  const byRound = [...rounds.values()].map((gs) => ({ gs, meanA: gs.reduce((s, g) => s + g.a, 0) / gs.length }));
  return (lr, ls) => {
    const tauR2 = Math.exp(2 * lr);
    const tauS2 = Math.exp(2 * ls);
    let logDet = 0;
    let quad = 0;
    let num = 0;
    let prec = 0;
    for (const { gs, meanA } of byRound) {
      const w = tauR2 / meanA;
      let sd = 0;
      let sdy = 0;
      let sdyy = 0;
      for (const g of gs) {
        const v = (g.v + tauS2) / g.a;
        logDet += Math.log(v);
        sd += 1 / v;
        sdy += g.y / v;
        sdyy += (g.y * g.y) / v;
      }
      const k = 1 + w * sd;
      logDet += Math.log(k);
      quad += sdyy - (w * sdy * sdy) / k;
      prec += sd / k;
      num += sdy / k;
    }
    return -0.5 * (logDet + Math.log(prec) + quad - (num * num) / prec);
  };
};

type ValueOptions = { df?: number; sensitivities?: Record<ValueRef, number>; sessions?: readonly SessionRef[]; noData?: boolean; ctx: EstimatorCtx };

const value = (x: number, total: number, own: number, o: ValueOptions): ProfileValue => ({
  value: known(x, 0),
  total,
  own,
  df: o.df ?? 0,
  spreadKind: 'parameter',
  sensitivities: o.sensitivities ?? {},
  source: {
    kind: 'learned',
    sessions: (o.sessions ?? []).map((ref) => ({ ref, stats: '' })),
    used: {},
    hyper: o.ctx.hyper,
    against: '',
    gameVersion: null,
    estimatorVersion: 1,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

/** A τ posterior as a stored value: its median ± half its 95 % interval in sds. */
const tauValue = (p: TauPosterior, ctx: EstimatorCtx): ProfileValue => {
  const sd = (p.hi - p.lo) / (2 * 1.959963984540054);
  return value(p.median, sd, sd, { ctx });
};

/** A flat prior: the data alone. */
const FLAT = { mean: 0, sd: Number.POSITIVE_INFINITY };

/** One track's sessions with the refs of the sessions it learned from and of the values its observations read. */
type TrackData = { groups: Group[]; sessions: SessionRef[]; reads: Set<ValueRef> };

/** Each track's data in `s`, and every track the statistic names (data or none). */
function trackData(spec: Spec, s: PitLossStat, read: ReadValue): { named: ProfileId[]; data: Map<ProfileId, TrackData> } {
  const named = new Set<ProfileId>();
  const data = new Map<ProfileId, TrackData>();
  for (const session of s) {
    named.add(session.track);
    const own = spec.own(session, read);
    if (own === null || !(own.variance > 0) || !(session.weight > 0)) continue;
    const at = onScale(spec.key, own);
    if (at === null) continue;
    let d = data.get(session.track);
    if (d === undefined) {
      d = { groups: [], sessions: [], reads: new Set() };
      data.set(session.track, d);
    }
    d.groups.push({ y: at.y, v: at.v, a: session.weight, round: session.round });
    d.sessions.push(session.ref);
    // every value it reads, also one its value does not move with: the sessions' weights do
    for (const ref of spec.readRefs(session)) d.reads.add(ref);
  }
  return { named: [...named].sort(), data };
}

// The level's scale (P0's levelUnit; M8's levelScale): the entry's unit for the lane losses and the share, logs for the
// share noise (`levelUnit: 'dimensionless'`)

const isLog = (key: EntryKey): boolean => entryOf(key)?.levelUnit === 'dimensionless';

/** A session's observation on the level's scale, or none (a log level of a value ≤ 0). */
const onScale = (key: EntryKey, o: Own): { y: number; v: number } | null => {
  if (!isLog(key)) return { y: o.value, v: o.variance };
  return o.value > 0 ? { y: Math.log(o.value), v: o.variance / (o.value * o.value) } : null;
};

/** A level-scale mean and sd back in the entry's unit (logs: linearised at the value). */
const offScale = (key: EntryKey, m: number, sd: number): { value: number; se: number } => {
  if (!isLog(key)) return { value: m, se: sd };
  const value = Math.exp(m);
  return { value, se: value * sd };
};

/** One track's data-only value in the entry's unit from its sessions on the level's scale, its τs given (`perSessionPooled`, design §6). */
const ownValue = (key: EntryKey, groups: readonly Group[], taus: { round: TauPosterior; session: TauPosterior }, nu: number): { value: number; se: number } => {
  const est = perSessionPooled(
    { estimate: (g: Group) => ({ value: g.y, se: Math.sqrt(g.v) }) },
    groups.map((g) => ({ s: g, weight: g.a, round: g.round })),
    FLAT,
    { session: fromPosterior(taus.session), round: fromPosterior(taus.round) },
    nu,
  );
  return offScale(key, est.value, est.spread);
};

/** The estimate of `spec`: the track population and every track the statistic names. */
function estimateTracks(spec: Spec, s: PitLossStat, prior: ReadValue, read: ReadValue, ctx: EstimatorCtx): ProfileValues {
  const key = spec.key;
  const nu = ctx.hyper.nu;
  const pop = TRACK_POPULATION;
  const tauKeys = { round: `${key}.tauRound`, session: `${key}.tauSession` } as const;
  const between = {
    key: `${key}.tauBetween`,
    round: `${key}.tauRound.tauBetween`,
    session: `${key}.tauSession.tauBetween`,
  } as const;
  const { named, data } = trackData(spec, s, read);
  const withData = [...data.keys()].sort();

  // 1. each track's round and session τ, pulled toward the population's (R61)
  const taus = profileTaus(
    withData.map((id) => ({ id, logLik: nestedLogLik((data.get(id) as TrackData).groups) })),
    { round: logPrior(prior(pop, tauKeys.round), declaredOf(tauKeys.round)), session: logPrior(prior(pop, tauKeys.session), declaredOf(tauKeys.session)) },
    logPrior(prior(pop, between.session), declaredOf(between.session)),
  );
  const tausOf = (id: ProfileId) => taus.byProfile[id] ?? taus.population;

  // 2. each track's data-only value; the between spread and the population's value from them (the population a root)
  const own = new Map<ProfileId, { value: number; se: number }>();
  for (const id of withData) own.set(id, ownValue(key, (data.get(id) as TrackData).groups, tausOf(id), nu));
  const groups = withData.map((id) => ({ y: (own.get(id) as { value: number }).value, v: (own.get(id) as { se: number }).se ** 2 }));
  const root = rootOf(key, prior);
  const popValues: Record<EntryKey, ProfileValue> = {};
  let population: { value: number; sd: number };
  let tb: number;
  if (groups.length === 0) {
    // no track's data: every population value its root's declared default (C86)
    population = { value: root.value, sd: root.spread };
    tb = declaredOf(between.key).value;
    popValues[key] = value(root.value, root.spread, root.spread, { ctx, noData: true });
    for (const k of [tauKeys.round, tauKeys.session, between.key, between.round, between.session]) {
      const d = declaredOf(k);
      popValues[k] = value(d.value, d.spread, d.spread, { ctx, noData: true });
    }
  } else {
    const tbPost = tauPosterior(groups, logPrior(prior(pop, between.key), declaredOf(between.key)), 401, nu);
    tb = tbPost.median;
    let sw = 0;
    let swy = 0;
    for (const g of groups) {
      const w = 1 / (g.v + tb * tb);
      sw += w;
      swy += w * g.y;
    }
    const r = shrink(swy / sw, 1 / Math.sqrt(sw), root.value, root.spread);
    population = { value: r.value, sd: r.spread };
    popValues[key] = value(population.value, population.sd, population.sd, { ctx, sessions: withData.flatMap((id) => (data.get(id) as TrackData).sessions) });
    popValues[tauKeys.round] = tauValue(taus.population.round, ctx);
    popValues[tauKeys.session] = tauValue(taus.population.session, ctx);
    popValues[between.key] = tauValue(tbPost, ctx);
    popValues[between.round] = tauValue(taus.spread, ctx);
    popValues[between.session] = tauValue(taus.spread, ctx);
  }
  const out: ProfileValues = { [pop]: popValues };

  // a value of the population as a track without data has it (C86): its value ± its between spread
  const asParent = (k: EntryKey, tbKey: EntryKey): ProfileValue => {
    const p = popValues[k] as ProfileValue;
    const t = numberOf(popValues[tbKey]) as number;
    return value(numberOf(p) as number, Math.hypot(t, p.total), t, { ctx, sensitivities: { [refOf(pop, k)]: 1 }, noData: true });
  };

  // 3. each track pulled toward the population (R65); without data exactly its parent ± its between spread (C86)
  const pulled = (o: { value: number; se: number }, mean: number) => tShrink(o, { mean, tauBetween: tb }, nu);
  const popRef = refOf(pop, key);
  for (const id of named) {
    const o = own.get(id);
    if (o === undefined) {
      out[id] = { [key]: asParent(key, between.key), [tauKeys.round]: asParent(tauKeys.round, between.round), [tauKeys.session]: asParent(tauKeys.session, between.session) };
      continue;
    }
    const t = tausOf(id);
    const d = data.get(id) as TrackData;
    const p = pulled(o, population.value);
    // the sensitivities (math §8.1): central secants, step the read's own spread
    const sensitivities: Record<ValueRef, number> = {};
    const h = population.sd > 0 ? population.sd : 1e-6 * Math.max(1, Math.abs(population.value));
    sensitivities[popRef] = (pulled(o, population.value + h).value - pulled(o, population.value - h).value) / (2 * h);
    let readVar = 0;
    const sessionsOf = s.filter((session) => session.track === id);
    for (const ref of [...d.reads].sort()) {
      const at = ref.indexOf('|');
      const [profile, rk] = [ref.slice(0, at), ref.slice(at + 1)];
      const rv = read(profile, rk);
      const x = numberOf(rv);
      if (rv === undefined || x === undefined) continue;
      const step = rv.own > 0 ? rv.own : 1e-6 * Math.max(1, Math.abs(x));
      const shifted = (by: number): number => {
        const moved: ReadValue = (pp, kk) => (pp === profile && kk === rk ? { ...rv, value: known(x + by, 0) } : read(pp, kk));
        const groupsAt = trackData(spec, sessionsOf, moved).data.get(id);
        if (groupsAt === undefined) return p.value;
        return pulled(ownValue(key, groupsAt.groups, t, nu), population.value).value;
      };
      const sens = (shifted(step) - shifted(-step)) / (2 * step);
      sensitivities[ref] = sens;
      readVar += (sens * rv.total) ** 2;
    }
    const total = Math.sqrt(p.sd * p.sd + ((sensitivities[popRef] as number) * population.sd) ** 2 + readVar);
    out[id] = {
      [key]: value(p.value, total, p.sd, { ctx, sensitivities, sessions: d.sessions, df: Math.max(0, d.groups.length - 1) }),
      [tauKeys.round]: tauValue(t.round, ctx),
      [tauKeys.session]: tauValue(t.session, ctx),
    };
  }
  return out;
}

/** The estimator of `spec` (C62a): parents per entry-keys §3, a track's the track population's same key, the population a root. */
function pitLossEstimator(spec: Spec): Estimator<PitLossStat> {
  const key = spec.key;
  const each = [key, `${key}.tauRound`, `${key}.tauSession`];
  const population = [`${key}.tauBetween`, `${key}.tauRound.tauBetween`, `${key}.tauSession.tauBetween`];
  return {
    id: spec.id,
    unit: 'pit-loss',
    entries: [...each, ...population],
    isolatedBy: spec.isolatedBy,
    reads: spec.reads,
    kind: 'quick',
    version: 1,
    parents: {
      ...Object.fromEntries(each.map((k) => [k, { track: { profile: TRACK_POPULATION, key: k }, trackPopulation: null }])),
      ...Object.fromEntries(population.map((k) => [k, { trackPopulation: null }])),
    },
    measure: (slice) => measureStops(slice),
    empty: [],
    combine,
    subtract,
    discount,
    estimate: (s, prior, read, ctx) => estimateTracks(spec, s, prior, read, ctx),
    fromValue: () => [],
    observe: (s, read) => {
      const values: Record<ValueRef, Observation> = {};
      for (const session of s) {
        const own = spec.own(session, read);
        if (own === null) continue;
        values[refOf(session.track, key)] = { kind: 'normal', value: own.value, variance: own.variance, df: own.df, sensitivities: own.sensitivities };
      }
      return { values, blocks: [] };
    },
  };
}

/** Every estimator of `pit-loss`, in chain order: the three lane losses, then the in-lap share that reads them. */
export const PIT_LOSS_ESTIMATORS: readonly Estimator<unknown>[] = SPECS.map((spec) => pitLossEstimator(spec) as Estimator<unknown>);
