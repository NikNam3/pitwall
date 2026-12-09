// R83's estimators in `race-hazard` (race model run5 revision §2.2, R83, R88; math §2.1 "neutralised lap time", §2.6,
// §3.2, §4.3; R61, R63, R65; C26, C31, C47, C62a, C86): the SC queue's lap (`race-hazard.scPaceFactor`), the lap a car
// runs while it closes up to the queue (`race-hazard.scDeltaFactor`), the gap each car keeps in the queue
// (`race-hazard.scQueueGapMs`) and a VSC lap (`race-hazard.vscPaceFactor`); each factor of the race's base lap `T_s`
// (`session-levels.base` at the race's session value, `levelReads`, R88), each track's value kind 1 toward the track
// population's (`kind1Stage`: the factors' levels in logs, the gap's in ms).
//
// The laps (run5 revision §2.2 "What teaches"): fully neutralised laps of a race (wet ones included: no wetness term
// acts on a neutralised lap), on AI-driven frames, never an in-lap or an out-lap. A car's gap to the car ahead (the car
// one position ahead at the line, `positionAtEnd`) at a lap's end is the difference of the two cars' crossings of the
// line on that lap (`completedAt`), at its start the previous lap's. A fully SC lap is a **queue lap** when the gap rule
// holds (gap at most `scQueueMaxGapMs` at both ends, changed by at most `scQueueMaxGapChangeMs`; the measuring knobs of
// `race-hazard/config.ts`, C47) and the car ahead's same lap is a queue lap too; the queue's leader's laps (no car ahead)
// are (queue laps chain from the leader). Queue-lap status is about positions on track, whoever drives (a human car
// ahead is a link); only teaching follows the AI frames.
//  - `sc-pace`: the queue moves as one (each queued car's lap is the car ahead's plus the change of its gap), so its laps
//    of one lap number are one draw of the queue's pace: their mean over `T_s` per lap number; the race's value their
//    mean, its variance their scatter over their count;
//  - `sc-queue`: each queue lap's gap to the car ahead at its end (the leader's laps hold none);
//  - `sc-delta` (reads `sc-pace` and `sc-queue`): a fully SC lap that is no queue lap closes at the delta pace until the
//    car reaches its slot (`neutralisedLapMs`). One that ends with the car still short of its slot (its gap at the end
//    more than the learned `scQueueGapMs` plus the gap-change knob, the most a queued car's gap drifts) is closing for
//    the whole lap: its time over `T_s` (its queue share 0, so the learned `scPaceFactor` holds no weight in it). On a
//    lap the car reaches its slot, its time is the car ahead's plus the gap it closed, whatever the delta pace: such a
//    lap teaches `scDeltaFactor` nothing;
//  - `vsc-pace`: each fully VSC lap's time over `T_s`.
// Each race's value is the mean of its values, its variance their sample scatter over their count (no entry holds a
// neutralised lap's noise), so a race teaches an entry from two values on. Raw laps per session: quick (C31.1).
import { currentLaps, isPerRaceLength, type EntryKey, type LapRecord, type ParentRef, type ProfileId, type ProfileKind, type RaceLength, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, Estimator, EstimatorCtx, Observation, ProfileValues, ReadValue, SessionSlice } from '@pitwall/engine/readers';
import { entryOf } from '../shared/entries/index.ts';
import { dropTail } from '../shared/estimation/matrix.ts';
import { neutralisedMsByKind } from '../lap-classes/index.ts';
import { keysOf } from '../race-interaction/pooling.ts';
import { entriesOf, kind1Stage, refOf, refOfSlice, roleAt, type Group } from '../tyre-pace/common.ts';
import { RACE_HAZARD_CONFIG } from './config.ts';

const UNIT = 'race-hazard';
const VERSION = 1;
const TRACK_POPULATION: ProfileId = 'track:population';

export const RACE_HAZARD_PACE_IDS = { scPace: 'race-hazard.sc-pace', scQueue: 'race-hazard.sc-queue', scDelta: 'race-hazard.sc-delta', vscPace: 'race-hazard.vsc-pace' } as const;
const IDS = RACE_HAZARD_PACE_IDS;
const KEYS = { scPace: 'race-hazard.scPaceFactor', scQueue: 'race-hazard.scQueueGapMs', scDelta: 'race-hazard.scDeltaFactor', vscPace: 'race-hazard.vscPaceFactor' } as const;

/** T's session value (R88): the upstream levels every neutralised lap is measured against. */
const LEVELS = 'session-levels.levels';
const BASE = 'session-levels.base';

// ---------------------------------------------------------------------------------------------------------------------
// The statistic: raw laps only (C31)

/** One fully SC lap that teaches: its lap number, time, whether it is a queue lap, whether a car is ahead, its gap at the end. */
type ScLap = { lap: number; ms: number; queue: boolean; ahead: boolean; gapEndMs: number | null };

/** One race: its ref, round, track, setting, its teaching fully SC laps and fully VSC lap times. */
type PaceSession = { ref: SessionRef; round: string; track: ProfileId | null; raceLength: RaceLength | 'unknown'; sc: readonly ScLap[]; vsc: readonly number[] };

/** The statistic: the sessions in the order combined. */
export type PaceStat = readonly PaceSession[];

/** The entries' teaching kinds (races; every entry alike). */
const TEACHES: readonly string[] = entryOf(KEYS.scPace)?.teaches ?? [];

/** The queue-lap knobs (C47): the run's configuration, else the declared defaults. */
const knobsOf = (ctx: EstimatorCtx): { maxGap: number; maxChange: number } => {
  const c = { ...RACE_HAZARD_CONFIG.defaults, ...ctx.config[RACE_HAZARD_CONFIG.key] };
  return { maxGap: c.scQueueMaxGapMs, maxChange: c.scQueueMaxGapChangeMs };
};

/** Whether the whole lap ran under `kind`: its time under it (`lap-classes`' `neutralisedMsByKind`, C43) is its lap time. */
const fully = (l: DeepReadonly<LapRecord>, kind: 'sc' | 'vsc'): boolean => l.lapTimeMs > 0 && neutralisedMsByKind(l)[kind] >= l.lapTimeMs;

/** One race's statistic (see the header). */
function measurePace(slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx): PaceStat {
  const session: Omit<PaceSession, 'sc' | 'vsc'> = { ref: refOfSlice(slice), round: slice.round, track: slice.association.track ?? null, raceLength: slice.settings.raceLength };
  if (slice.kind === 'none' || !TEACHES.includes(slice.kind) || session.track === null) return [{ ...session, sc: [], vsc: [] }];
  const laps = currentLaps(slice.projection.laps as readonly LapRecord[]);
  const crossed = new Map<string, number>(laps.map((l) => [`${l.positionAtEnd}|${l.lapNumber}`, l.completedAt]));
  const at = (position: number, lap: number): number | undefined => crossed.get(`${position}|${lap}`);
  const { maxGap, maxChange } = knobsOf(ctx);
  const fullSc = laps.filter((l) => fully(l, 'sc'));
  // the gap rule per position and lap; then the chain from the leader, position by position
  const rule = new Map<string, boolean>();
  const gapEnd = new Map<string, number | null>();
  for (const l of fullSc) {
    const key = `${l.positionAtEnd}|${l.lapNumber}`;
    if (l.positionAtEnd <= 1) {
      rule.set(key, true);
      gapEnd.set(key, null);
      continue;
    }
    const aheadEnd = at(l.positionAtEnd - 1, l.lapNumber);
    const gap1 = aheadEnd === undefined ? null : l.completedAt - aheadEnd;
    const startOwn = at(l.positionAtEnd, l.lapNumber - 1);
    const startAhead = at(l.positionAtEnd - 1, l.lapNumber - 1);
    const gap0 = startOwn === undefined || startAhead === undefined ? null : startOwn - startAhead;
    gapEnd.set(key, gap1);
    rule.set(key, gap0 !== null && gap1 !== null && gap0 <= maxGap && gap1 <= maxGap && Math.abs(gap1 - gap0) <= maxChange);
  }
  const chained = new Map<string, boolean>();
  const queueLap = (position: number, lap: number): boolean => {
    const key = `${position}|${lap}`;
    const hit = chained.get(key);
    if (hit !== undefined) return hit;
    const q = rule.get(key) === true && (position <= 1 || queueLap(position - 1, lap));
    chained.set(key, q);
    return q;
  };
  const teaching = (l: DeepReadonly<LapRecord>): boolean => !l.inLap && !l.outLap && l.lapTimeMs > 0 && roleAt(slice, l.carId, l.frame)?.role === 'ai';
  const sc: ScLap[] = fullSc
    .filter(teaching)
    .map((l) => ({ lap: l.lapNumber, ms: l.lapTimeMs, queue: queueLap(l.positionAtEnd, l.lapNumber), ahead: l.positionAtEnd > 1, gapEndMs: gapEnd.get(`${l.positionAtEnd}|${l.lapNumber}`) ?? null }));
  const vsc = laps.filter((l) => fully(l, 'vsc') && teaching(l)).map((l) => l.lapTimeMs);
  return [{ ...session, sc, vsc }];
}

const algebra = {
  kind: 'quick' as const,
  version: VERSION,
  measure: (slice: DeepReadonly<SessionSlice>, ctx: EstimatorCtx): PaceStat => measurePace(slice, ctx),
  empty: [] as PaceStat,
  combine: (a: PaceStat, b: PaceStat): PaceStat => (b.length === 0 ? a : a.length === 0 ? b : [...a, ...b]),
  subtract: (a: PaceStat, b: PaceStat): PaceStat => dropTail(a, b),
  /** Every race counts alike (no age weight): the identity. */
  discount: (s: PaceStat): PaceStat => s,
  fromValue: (): PaceStat => [],
};

// ---------------------------------------------------------------------------------------------------------------------
// A race's values

const numberOf = (v: DeepReadonly<{ value: { known: boolean; value?: number } }> | undefined): number | undefined => (v !== undefined && v.value.known ? (v.value.value as number) : undefined);

/** The key a session with setting `rl` reads of `key` (R68): `<key>#<rl>` for a per-setting entry at a known setting. */
const atSetting = (key: EntryKey, rl: RaceLength | 'unknown'): EntryKey => {
  const e = entryOf(key);
  return e !== undefined && rl !== 'unknown' && isPerRaceLength(e) ? `${key}#${rl}` : key;
};

/** The race's `T_s` (its session value, read naming the session) and its ref; null where none is read. */
const baseOf = (s: PaceSession, read: ReadValue): { t: number; ref: ValueRef } | null => {
  if (s.track === null) return null;
  const key = atSetting(BASE, s.raceLength);
  const t = numberOf(read(s.track, key, s.ref));
  return t === undefined || !(t > 0) ? null : { t, ref: refOf(s.track, key) };
};

/** A race's value of one entry: the mean of its values, its variance (their sample scatter over their count), its df and ∂ value / ∂ `T_s`. */
type RaceValue = { value: number; variance: number; df: number; dT: number; tRef: ValueRef | null };

/** The mean and sample variance of `xs` over their count; null under two values. */
const meanOf = (xs: readonly number[]): { mean: number; variance: number; df: number } | null => {
  const n = xs.length;
  if (n < 2) return null;
  const mean = xs.reduce((a, x) => a + x, 0) / n;
  const ss = xs.reduce((a, x) => a + (x - mean) ** 2, 0);
  return { mean, variance: ss / (n - 1) / n, df: n - 1 };
};

/** Lap times over `T_s`: the race's factor (∂ / ∂ T_s = − factor / T_s). */
const factorOf = (s: PaceSession, ms: readonly number[], read: ReadValue): RaceValue | null => {
  const base = baseOf(s, read);
  if (base === null) return null;
  const m = meanOf(ms.map((x) => x / base.t));
  return m === null ? null : { value: m.mean, variance: m.variance, df: m.df, dT: -m.mean / base.t, tRef: base.ref };
};

/** `sc-pace`: the queue laps' mean time per lap number (the queue moves as one), over `T_s`. */
const scPaceOf = (s: PaceSession, read: ReadValue): RaceValue | null => {
  const byLap = new Map<number, number[]>();
  for (const l of s.sc) if (l.queue) byLap.set(l.lap, [...(byLap.get(l.lap) ?? []), l.ms]);
  const means = [...byLap.keys()].sort((a, b) => a - b).map((lap) => {
    const xs = byLap.get(lap) as number[];
    return xs.reduce((a, x) => a + x, 0) / xs.length;
  });
  return factorOf(s, means, read);
};

/** `sc-queue`: each queue lap's gap to the car ahead at its end. */
const scQueueOf = (s: PaceSession): RaceValue | null => {
  const m = meanOf(s.sc.flatMap((l) => (l.queue && l.ahead && l.gapEndMs !== null ? [l.gapEndMs] : [])));
  return m === null ? null : { value: m.mean, variance: m.variance, df: m.df, dT: 0, tRef: null };
};

/**
 * `sc-delta`: the laps closing for the whole lap (no queue lap, the car still short of its slot at the end: its gap more
 * than the learned queue gap plus the gap-change knob). Their closing share is 1, so by `neutralisedLapMs` each one's
 * time is `T_s · scDeltaFactor` (the queue share, at the learned `scPaceFactor`, is 0): its time over `T_s`.
 */
const scDeltaOf = (s: PaceSession, read: ReadValue, ctx: EstimatorCtx): RaceValue | null => {
  if (s.track === null) return null;
  const slot = numberOf(read(s.track, KEYS.scQueue));
  if (slot === undefined) return null;
  const { maxChange } = knobsOf(ctx);
  const closing = s.sc.filter((l) => !l.queue && l.ahead && l.gapEndMs !== null && l.gapEndMs > slot + maxChange);
  return factorOf(
    s,
    closing.map((l) => l.ms),
    read,
  );
};

/** `vsc-pace`: each fully VSC lap's time over `T_s`. */
const vscPaceOf = (s: PaceSession, read: ReadValue): RaceValue | null => factorOf(s, s.vsc, read);

// ---------------------------------------------------------------------------------------------------------------------
// The estimators

/** A track's value and τs toward the track population's same key; the population's keys and every between spread roots. */
const trackParents = (key: EntryKey): Record<EntryKey, Partial<Record<ProfileKind, ParentRef>>> => {
  const k = keysOf(key);
  const shrinking = (x: EntryKey): Partial<Record<ProfileKind, ParentRef>> => ({ track: { profile: TRACK_POPULATION, key: x }, trackPopulation: null });
  const root = { trackPopulation: null };
  return { [key]: shrinking(key), [k.tauRound]: shrinking(k.tauRound), [k.tauSession]: shrinking(k.tauSession), [k.tauRoundBetween]: root, [k.tauSessionBetween]: root, [k.tauBetween]: root };
};

const KIND1_BLOCK =
  "a kind-1 value with its levels: each track's value, its round and session τ and the track population's between spreads rest on the same races' observations (the nested marginal, `profileTaus`, R61; math §4.3)";

const LAPS_TEACH = "fully neutralised laps of a race (wet ones included), on AI-driven frames, neither an in-lap nor an out-lap; a car's gaps to the car one position ahead from the two cars' line crossings";

/** The tracks the statistic names (every one, data or none). */
const namedTracks = (s: PaceStat): ProfileId[] => [...new Set(s.flatMap((x) => (x.track === null ? [] : [x.track])))].sort();

/** An R83 estimator of `key` from each race's value `of` (factors on logs, the gap in ms). */
function paceEstimator(o: {
  id: string;
  key: EntryKey;
  log: boolean;
  reads: readonly string[];
  isolatedBy: string;
  of: (s: PaceSession, read: ReadValue, ctx: EstimatorCtx) => RaceValue | null;
}): Estimator<PaceStat> {
  return {
    ...algebra,
    id: o.id,
    unit: UNIT,
    entries: entriesOf(o.id).map((e) => e.key),
    blockBecause: KIND1_BLOCK,
    isolatedBy: o.isolatedBy,
    reads: [LEVELS, ...o.reads],
    levelReads: [LEVELS],
    parents: trackParents(o.key),
    estimate: (s, prior, read, ctx) => {
      const out: ProfileValues = {};
      const data = new Map<ProfileId, Group[]>();
      for (const session of s) {
        if (session.track === null) continue;
        const r = o.of(session, read, ctx);
        if (r === null) continue;
        // on the level's scale: logs for a factor (∂ log value / ∂ T_s = (∂ value / ∂ T_s) / value)
        const y = o.log ? Math.log(r.value) : r.value;
        const v = o.log ? r.variance / (r.value * r.value) : r.variance;
        const dy: Record<ValueRef, number> = r.tRef === null || r.dT === 0 ? {} : { [r.tRef]: o.log ? r.dT / r.value : r.dT };
        data.set(session.track, [...(data.get(session.track) ?? []), { y, v, a: 1, round: session.round, ref: session.ref, dy }]);
      }
      kind1Stage({ key: o.key, population: TRACK_POPULATION, named: namedTracks(s), data, log: o.log, prior, read, ctx, out });
      return out;
    },
    observe: (s, read, ctx) => {
      // each track's races pooled by precision (in a run: this race alone)
      const pooled = new Map<ProfileId, { p: number; py: number; df: number; dy: Record<ValueRef, number>[]; w: number[] }>();
      for (const session of s) {
        if (session.track === null) continue;
        const r = o.of(session, read, ctx);
        if (r === null || !(r.variance > 0)) continue;
        const acc = pooled.get(session.track) ?? { p: 0, py: 0, df: 0, dy: [], w: [] };
        const p = 1 / r.variance;
        acc.p += p;
        acc.py += p * r.value;
        acc.df += r.df;
        acc.dy.push(r.tRef === null || r.dT === 0 ? {} : { [r.tRef]: r.dT });
        acc.w.push(p);
        pooled.set(session.track, acc);
      }
      const values: Record<ValueRef, Observation> = {};
      for (const [track, acc] of pooled) {
        const sensitivities: Record<ValueRef, number> = {};
        acc.dy.forEach((d, i) => {
          for (const [ref, x] of Object.entries(d) as [ValueRef, number][]) sensitivities[ref] = (sensitivities[ref] ?? 0) + ((acc.w[i] as number) / acc.p) * x;
        });
        values[refOf(track, o.key)] = { kind: 'normal', value: acc.py / acc.p, variance: 1 / acc.p, df: acc.df, sensitivities };
      }
      return { values, blocks: [] };
    },
  };
}

const scPace = paceEstimator({
  id: IDS.scPace,
  key: KEYS.scPace,
  log: true,
  reads: [],
  isolatedBy: `${LAPS_TEACH}: the queue laps (the gap rule of the config's knobs at both ends, chained from the leader; the leader's laps), their mean time per lap number over the race's T_s`,
  of: (s, read) => scPaceOf(s, read),
});

const scQueue = paceEstimator({
  id: IDS.scQueue,
  key: KEYS.scQueue,
  log: false,
  reads: [],
  isolatedBy: `${LAPS_TEACH}: each queue lap's gap to the car ahead at its end (queue laps chained from the leader by the gap rule of the config's knobs)`,
  of: (s) => scQueueOf(s),
});

const scDelta = paceEstimator({
  id: IDS.scDelta,
  key: KEYS.scDelta,
  log: true,
  reads: [IDS.scPace, IDS.scQueue],
  isolatedBy: `${LAPS_TEACH}: the fully SC laps that are no queue lap and end with the car still short of its slot (its gap more than the learned scQueueGapMs plus the gap-change knob), closing for the whole lap, their time over the race's T_s`,
  of: scDeltaOf,
});

const vscPace = paceEstimator({
  id: IDS.vscPace,
  key: KEYS.vscPace,
  log: true,
  reads: [],
  isolatedBy: `${LAPS_TEACH}: each fully VSC lap's time over the race's T_s`,
  of: (s, read) => vscPaceOf(s, read),
});

/** R83's estimators in chain order: the queue's pace and gap before the delta pace that reads them, then the VSC pace. */
export const RACE_HAZARD_PACE_ESTIMATORS: readonly Estimator<unknown>[] = [scPace, scQueue, scDelta, vscPace] as unknown as readonly Estimator<unknown>[];
