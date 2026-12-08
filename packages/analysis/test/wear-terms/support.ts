// Shared by E13's tests (race model Plan 2 E13; math §2.2, §3.2, §7; R31, R44, R57, R61, R62, R68; C8, C26, C31,
// C62a): race slices whose cars' laps carry their wear (the mean of the four corners, design §1), their fitted set's
// `usableLife` and their SC or VSC share, the declared values of `wear-terms`' and `wear-factors`' entries as a run
// snapshot holds them, and the simulated draws `checkEstimator` recovers.
//
// A lap's wear is its green prediction (math §2.2: 70/usableLife × tyre factor × the track's correction of the compound
// × the driver's factor; the track's overall correction is held at 1, so it is neutral whether a reader multiplies it
// in) times the lap's neutralised ratio. The draws use only whole green laps and whole SC or VSC laps (share 1), so
// they hold for any rule on a partly neutralised lap (an open question of the test phase).
import { carId, known, unknown, type ActualCompound, type Association, type EntryKey, type LapRecord, type ProfileId, type ProfileValue, type RaceLength, type SessionKind, type Span, type ValueRef, type WeatherRecord } from '@pitwall/domain';
import { LEARN_HYPER_DEFAULTS, actualCompoundFromCode } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import type { Rng } from '../../../engine/src/util/rng.ts';
import type { Simulated } from '../../../engine/test/support/estimator-properties.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { history, lap, neutralisation } from '../../../../test-support/builders/index.ts';
import { ALL_ENTRIES } from '../../src/index.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { driverSpan } from '../shared/refine/support.ts';

export const SC = 'wear-terms.neutralised.sc';
export const VSC = 'wear-terms.neutralised.vsc';
export const DRYING = 'wear-terms.dryingPerS';
export const HEAT = 'wear-terms.heatPerC';
/**
 * The driver's learned log scatter of one lap's wear around its prediction (E12's catalogue entry; supervisor ruling),
 * as R84 holds it: the track's field lap noise × the driver's factor against it.
 */
export const FIELD_LAP_NOISE = 'wear-factors.fieldLapNoise';
export const DRIVER_LAP_NOISE = 'wear-factors.driverLapNoiseFactor';
export const LAP_NOISE = FIELD_LAP_NOISE;

/** The estimator ids (entry-keys §1, last column; F8's split of `wear-terms.neutralised`). */
export const IDS = { sc: 'wear-terms.neutralised-sc', vsc: 'wear-terms.neutralised-vsc' } as const;

export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
export const TRACK: ProfileId = 'track:3';
export const SETTINGS: readonly RaceLength[] = ['veryShort', 'short', 'medium', 'mediumLong', 'long', 'full'];

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** Frames per lap: lap n of car slot c completes on frame n · 100 + c, at n · 90 s. */
export const FRAMES_PER_LAP = 100;
export const LAP_MS = 90_000;
const MS_PER_FRAME = LAP_MS / FRAMES_PER_LAP;
/** The game's wear limit the green prediction measures `usableLife` against (math §2.2). */
export const WEAR_LIMIT_PCT = 70;

/** The planted read values of one draw: the tyre factor per compound, the track's correction per compound, each car's driver factor. */
export type Factors = { tyre: Readonly<Record<number, number>>; corr: Readonly<Record<number, number>>; driver: Readonly<Record<number, number>> };
export const UNIT_FACTORS: Factors = { tyre: {}, corr: {}, driver: {} };

/** The green prediction of car `slot` on compound `code` with a set of `life` laps' usable life (math §2.2), in % per lap. */
export const greenPct = (f: Factors, code: number, slot: number, life: number): number =>
  (WEAR_LIMIT_PCT / life) * (f.tyre[code] ?? 1) * (f.corr[code] ?? 1) * (f.driver[slot] ?? 1);

/** A neutralisation over laps `fromLap` … `fromLap + laps − 1` of every car; `share` its share of each of those laps (default 1). */
export type Period = { kind: 'SC' | 'VSC'; fromLap: number; laps: number; share?: number };

/**
 * One car of a slice: its slot, its compound (the game's actual compound id), its set's usable life, its role over
 * the whole session (default AI); `hidden`: realism hides its wear and sets (C8); `ratio(kind, lap)`: its neutralised
 * lap's wear against its green prediction (default 1); `noise(lap)`: a factor on every lap's wear (default 1).
 */
export type CarSpec = {
  slot: number;
  code: number;
  life?: number;
  role?: 'ai' | 'human';
  hidden?: boolean;
  ratio?: (kind: 'SC' | 'VSC', lapNumber: number) => number;
  noise?: (lapNumber: number) => number;
};

/** The AI driver of slot `slot`, and the person of a human slot. */
export const aiDriverOf = (slot: number): ProfileId => `driver:ai:${10 + slot}`;
export const PERSON: ProfileId = 'driver:person:alex';

/** The association of a slice's cars on `track`: car `car:<slot>`, compound `tyre:<code>`, AI driver or person per role. */
export const assocOf = (track: ProfileId, cars: readonly CarSpec[], tyre?: Readonly<Record<number, ProfileId>>): Association => {
  const slots = Math.max(...cars.map((c) => c.slot)) + 1;
  const bySlot = new Map(cars.map((c) => [c.slot, c]));
  return {
    track,
    car: Array.from({ length: slots }, (_, s) => `car:${s}`),
    tyre: tyre ?? Object.fromEntries(cars.map((c) => [c.code, `tyre:${c.code}`])),
    aiDriver: Array.from({ length: slots }, (_, s) => ((bySlot.get(s)?.role ?? 'ai') === 'ai' ? aiDriverOf(s) : null)),
    humanDriver: Array.from({ length: slots }, (_, s) => (bySlot.get(s)?.role === 'human' ? PERSON : null)),
  };
};

/** The share of each period on lap `n` by kind. */
const sharesOn = (periods: readonly Period[], n: number): { sc: number; vsc: number } => {
  let sc = 0;
  let vsc = 0;
  for (const p of periods) {
    if (n < p.fromLap || n >= p.fromLap + p.laps) continue;
    if (p.kind === 'SC') sc += p.share ?? 1;
    else vsc += p.share ?? 1;
  }
  return { sc, vsc };
};

/** A lap's wear by corner as multiples of its mean (each set's mean 1, design §1: the model's one measure is the mean). */
type CornerWeights = { fl: number; fr: number; rl: number; rr: number };
/** Green laps' corners; neutralised laps' differ, so no single corner's ratio is the mean's (no corner weighs 1). */
export const GREEN_CORNERS: CornerWeights = { fl: 1.2, fr: 0.8, rl: 1.1, rr: 0.9 };
export const NEUTRALISED_CORNERS: CornerWeights = { fl: 2, fr: 0.4, rl: 0.7, rr: 0.9 };

/** Car `c`'s laps 1 … n: each lap's mean wear its green prediction × its neutralised ratio × its noise, each corner accumulated from 0. */
export const carLaps = (c: CarSpec, n: number, periods: readonly Period[], f: Factors): LapRecord[] => {
  const life = c.life ?? 25;
  const compound: ActualCompound = actualCompoundFromCode(c.code);
  const green = greenPct(f, c.code, c.slot, life);
  const worn = { fl: 0, fr: 0, rl: 0, rr: 0 };
  const out: LapRecord[] = [];
  for (let i = 0; i < n; i++) {
    const lapNumber = i + 1;
    const frame = (lapNumber * FRAMES_PER_LAP + c.slot) as LapRecord['frame'];
    const at = lapNumber * LAP_MS + c.slot;
    const s = sharesOn(periods, lapNumber);
    const kind: 'SC' | 'VSC' | null = s.sc > 0 ? 'SC' : s.vsc > 0 ? 'VSC' : null;
    const neutralisedShare = s.sc + s.vsc;
    // a whole neutralised lap wears ratio × green; a part one only over its share (the draws never use one); a sliver
    // under 2 s wears as green
    const sliver = neutralisedShare * LAP_MS < 2000;
    const ratio = kind === null || sliver ? 1 : 1 - neutralisedShare + neutralisedShare * (c.ratio?.(kind, lapNumber) ?? 1);
    const wear = green * ratio * (c.noise?.(lapNumber) ?? 1);
    const weights = kind === null || neutralisedShare < 0.5 ? GREEN_CORNERS : NEUTRALISED_CORNERS;
    const startC = { ...worn };
    for (const k of ['fl', 'fr', 'rl', 'rr'] as const) worn[k] += wear * weights[k];
    const endC = { ...worn };
    const mean = (endC.fl + endC.fr + endC.rl + endC.rr) / 4;
    const set = { actualCompound: compound, visualCompound: 'medium' as const, wearPct: mean, available: true, fitted: true, recommendedSession: 0, lifeSpanLaps: life + 5, usableLifeLaps: life, lapDeltaMs: 0 };
    out.push(
      lap({
        carId: carId(c.slot),
        lapNumber,
        lapTimeMs: LAP_MS,
        frame,
        completedAt: at,
        actualCompound: compound,
        tyreAgeAtStart: i,
        scShare: s.sc,
        vscShare: s.vsc,
        wearAtStartPct: c.hidden
          ? { fl: unknown('realism'), fr: unknown('realism'), rl: unknown('realism'), rr: unknown('realism') }
          : { fl: known(startC.fl, at), fr: known(startC.fr, at), rl: known(startC.rl, at), rr: known(startC.rr, at) },
        wearAtEndPct: c.hidden
          ? { fl: unknown('realism'), fr: unknown('realism'), rl: unknown('realism'), rr: unknown('realism') }
          : { fl: known(endC.fl, at), fr: known(endC.fr, at), rl: known(endC.rl, at), rr: known(endC.rr, at) },
        tyreSets: c.hidden ? unknown('realism') : known([set], at),
      }),
    );
  }
  return out;
};

/** The session-phase spans of the periods: each over its laps' frames (a sliver one: one frame per lap of it). */
export const periodSpans = (periods: readonly Period[]): Span[] =>
  periods.map((p, id) => {
    const startFrame = (p.fromLap - 1) * FRAMES_PER_LAP + 20;
    const endFrame = (p.fromLap - 1 + p.laps) * FRAMES_PER_LAP - ((p.share ?? 1) < 1 ? FRAMES_PER_LAP - 21 : 0);
    return neutralisation({ kind: p.kind, start: startFrame * MS_PER_FRAME, end: endFrame * MS_PER_FRAME, startFrame, endFrame, id });
  });

/** One weather record at frame 0: dry (`clear`) or rain. */
export const weatherOf = (rain: boolean): WeatherRecord[] => [{ frame: 0 as WeatherRecord['frame'], at: 0, weather: known(rain ? 'heavyRain' : 'clear', 0), trackTempC: known(30, 0), airTempC: known(22, 0) }];

/** Six AI cars, three on compound 18 (C3), three on 17 (C4). */
export const FIELD: readonly CarSpec[] = [0, 1, 2, 3, 4, 5].map((slot) => ({ slot, code: slot < 3 ? 18 : 17 }));

/**
 * One session on `track` (default a race of `laps` laps, full race length, dry): its cars' laps (default `FIELD`,
 * every lap green), its periods' shares and session-phase spans, its car-driver spans (each car's role over every
 * frame). `weekend` names its round.
 */
export const raceSlice = (o: {
  uid: string;
  weekend?: string;
  track?: ProfileId;
  laps: number;
  cars?: readonly CarSpec[];
  periods?: readonly Period[];
  factors?: Factors;
  kind?: SessionKind;
  raceLength?: RaceLength | 'unknown';
  rain?: boolean;
  tyre?: Readonly<Record<number, ProfileId>>;
}): DeepReadonly<SessionSlice> => {
  const cars = o.cars ?? FIELD;
  const periods = o.periods ?? [];
  const laps = cars.flatMap((c) => carLaps(c, o.laps, periods, o.factors ?? UNIT_FACTORS)).sort((a, b) => a.frame - b.frame);
  const roles = cars.map((c, i) => driverSpan(c.slot, c.role ?? 'ai', 0, (o.laps + 2) * FRAMES_PER_LAP, i));
  const track = o.track ?? TRACK;
  return sliceOf({
    ref: { sessionUid: o.uid, weekendId: o.weekend ?? `w-${o.uid}` },
    round: o.weekend ?? `w-${o.uid}`,
    feedCar: carId(0),
    kind: o.kind ?? 'race',
    startedAt: '2026-11-01T00:00:00Z',
    projection: history({ laps, weather: weatherOf(o.rain ?? false), spans: { 'session-phase-race': periodSpans(periods), 'car-driver': roles } }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(o.laps, 0), raceLength: o.raceLength ?? 'full' },
    track: unknown('notApplicable'),
    association: assocOf(track, cars, o.tyre),
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
};

/** Every key of the catalogue of estimator `id` (P0's catalogue, the generated τs and per-setting keys included). */
export const catalogueKeys = (id: string): EntryKey[] => ALL_ENTRIES.filter((e) => e.estimator === id).map((e) => e.key);

/** The estimators of `wear-factors` an E13 estimator reads (`wear-factors.*`): every one the catalogue names; 7 and 8 have none (R31). */
export const WEAR_FACTOR_ESTIMATORS: readonly string[] = [...new Set(ALL_ENTRIES.filter((e) => e.owner === 'wear-factors').map((e) => e.estimator))].filter(
  (id) => !id.endsWith('-7') && !id.endsWith('-8'),
);

/** The tyre profiles, the AI drivers and the populations the draws name. */
export const SIM_TYRES: readonly ProfileId[] = ['tyre:17', 'tyre:18'];
export const SIM_DRIVERS: readonly ProfileId[] = FIELD.map((c) => aiDriverOf(c.slot));

/**
 * The declared defaults of every `wear-terms` and `wear-factors` entry as a run snapshot holds them (each-scoped on its
 * type's population and on each of `profiles` of its type, population-scoped on its holder), plus the lap noise (R84:
 * each track's and the track population's field `noise` ± 0.01, each driver's and the driver populations' factor 1).
 */
export const declaredValues = (profiles: readonly ProfileId[] = [TRACK, ...SIM_TYRES, ...SIM_DRIVERS, PERSON, 'tyre:7', 'tyre:8'], noise = 0.05): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  const population = { track: 'track:population', tyre: 'tyre:population', driver: 'driver:ai-population' } as Record<string, ProfileId>;
  const ofType = (type: string): ProfileId[] => profiles.filter((p) => p.startsWith(`${type}:`));
  for (const e of ALL_ENTRIES) {
    if ((e.owner !== 'wear-terms' && e.owner !== 'wear-factors') || !('value' in e.declared) || !e.declared.value.known) continue;
    const v = pv(e.declared.value.value, e.declared.spread);
    const holders = e.scope === 'population' ? [e.holder ?? population[e.type] ?? 'tyre:population'] : [population[e.type] ?? 'tyre:population', ...(e.type === 'driver' ? ['driver:defaults'] : []), ...ofType(e.type)];
    for (const h of holders) (out[h] ??= {})[e.key] = v;
  }
  // R84: a driver's lap noise = the track's field (`noise`) × the driver's factor (1)
  for (const t of [...ofType('track'), 'track:population']) (out[t] ??= {})[FIELD_LAP_NOISE] = pv(noise, 0.01);
  for (const d of [...ofType('driver'), 'driver:ai-population', 'driver:defaults']) (out[d] ??= {})[DRIVER_LAP_NOISE] = pv(1, 0.01 / noise);
  return out;
};

/** `values` with `key` (and each of its per-setting keys) of each profile replaced by a known value (spread `spread`). */
export const withValues = (values: ProfileValues, key: EntryKey, byProfile: Readonly<Record<ProfileId, number>>, spread = 0.01): ProfileValues => {
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = { ...values };
  for (const [profile, x] of Object.entries(byProfile)) {
    const v = pv(x, spread);
    out[profile] = { ...out[profile], [key]: v, ...Object.fromEntries(SETTINGS.map((rl) => [`${key}#${rl}`, v])) };
  }
  return out;
};

/** The read values of `factors` written into `values`: tyre factors per compound, the track's corrections, the drivers' factors (overall correction 1). */
export const withFactors = (values: ProfileValues, f: Factors, track: ProfileId = TRACK): ProfileValues => {
  let out = withValues(values, 'wear-factors.trackCorrection', { [track]: 1 });
  for (const [code, x] of Object.entries(f.tyre)) out = withValues(out, 'wear-factors.tyre', { [`tyre:${code}`]: x });
  for (const [code, x] of Object.entries(f.corr)) out = withValues(out, `wear-factors.trackCorrection.${code}`, { [track]: x });
  for (const [slot, x] of Object.entries(f.driver)) out = withValues(out, 'wear-factors.driver', { [aiDriverOf(Number(slot))]: x });
  return out;
};

/** A standard normal draw (Box–Muller). */
export const normal = (rng: Rng): number => {
  const u = Math.max(rng.next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
};

const RACES = 8;
const RACE_LAPS = 20;
/** The lap noise the draws plant (log scatter of one lap's wear), and the values they hold for it. */
export const SIM_NOISE = 0.05;

/**
 * A draw of `key`'s neutralised factor (R62: a field term per compound, levels in logs): per compound `N_c` (SC about
 * 0.36, VSC about 0.3, ×e^{0.2 z}); the read factors drawn (tyre 0.55–0.75, correction 0.9–1.1, driver 0.95–1.05) and
 * held in the draw's values; per race (each its own round) the session value `θ_s,c = N_c · e^{0.1 z}` and three whole
 * laps of `kind` (laps 8–10) on which each car wears `θ_s,c` × its green prediction, every lap with a log-normal lap
 * noise of `SIM_NOISE`. Plants each `N_c` and each race's `θ_s,c`.
 */
export const simulateNeutralised =
  (key: EntryKey, kind: 'SC' | 'VSC') =>
  (rng: Rng): Simulated => {
    const base = kind === 'SC' ? 0.36 : 0.3;
    const truthN: Record<number, number> = { 17: base * Math.exp(0.2 * normal(rng)), 18: base * Math.exp(0.2 * normal(rng)) };
    const f: Factors = {
      tyre: { 17: 0.55 + 0.2 * rng.next(), 18: 0.55 + 0.2 * rng.next() },
      corr: { 17: 0.9 + 0.2 * rng.next(), 18: 0.9 + 0.2 * rng.next() },
      driver: Object.fromEntries(FIELD.map((c) => [c.slot, 0.95 + 0.1 * rng.next()])),
    };
    const sessions: DeepReadonly<SessionSlice>[] = [];
    const sessionTruth: Record<ValueRef, number>[] = [];
    for (let r = 0; r < RACES; r++) {
      const theta: Record<number, number> = { 17: truthN[17]! * Math.exp(0.1 * normal(rng)), 18: truthN[18]! * Math.exp(0.1 * normal(rng)) };
      const cars: CarSpec[] = FIELD.map((c) => {
        const noise = Array.from({ length: RACE_LAPS }, () => Math.exp(SIM_NOISE * normal(rng)));
        return { ...c, ratio: () => theta[c.code]!, noise: (n) => noise[n - 1]! };
      });
      sessions.push(raceSlice({ uid: `r${r}`, laps: RACE_LAPS, cars, periods: [{ kind, fromLap: 8, laps: 3 }], factors: f }));
      sessionTruth.push({ [ref('tyre:17', key)]: theta[17]!, [ref('tyre:18', key)]: theta[18]! });
    }
    return {
      truth: { 'tyre:17': { [key]: truthN[17]! }, 'tyre:18': { [key]: truthN[18]! } },
      sessions,
      sessionTruth,
      values: withFactors(declaredValues(undefined, SIM_NOISE), f),
    };
  };

/** A session `noData` stands for: a green race whose association names `profile` for compound 18. */
export const noDataSlice = (profile: ProfileId): DeepReadonly<SessionSlice> => raceSlice({ uid: `nodata-${profile}`, laps: 12, cars: [{ slot: 0, code: 18 }], tyre: { 18: profile } });

/** The estimator of `estimators` with id `id`. */
export const pick = (estimators: readonly Estimator<unknown>[] | undefined, id: string): Estimator<unknown> => {
  const e = estimators?.find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in WEAR_TERMS_ESTIMATORS`);
  return e;
};

export const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];

/** The observation of `profile`'s `key` in `observe(⊕ measure(slices))`, `read` over `values` (default: the declared ones). */
export const observed = (e: Estimator<unknown>, slices: readonly DeepReadonly<SessionSlice>[], profile: ProfileId, key: EntryKey, values: ProfileValues = declaredValues()): Observation | undefined => {
  const s = slices.reduce((acc, slice) => e.combine(acc, e.measure(slice, CTX)), e.empty);
  const out = e.observe(s, lookup(values), CTX).values;
  const r = ref(profile, key);
  return Object.hasOwn(out, r) ? out[r] : undefined;
};

/** A normal observation's value and variance (throws on none or counts). */
export const normalOf = (o: Observation | undefined): { value: number; variance: number } => {
  if (o === undefined || o.kind !== 'normal') throw new Error(`a neutralised factor observed as ${o?.kind ?? 'nothing'}`);
  return { value: o.value, variance: o.variance };
};
