// The held-out check's toy world (task CHECKSPEED; plan 2 `:558`; C84: synthetic sessions only), shared by the oracle
// test and the fold worker threads: a worker imports this module by `moduleHref` and builds the chain's input with
// `chainWork(args)` (estimators are functions, never structured-cloned), the sessions handed over as data.
import type { RaceLength } from '@pitwall/domain';
import type { Estimator } from '@pitwall/engine/readers';
import type { ChainInput, ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, entry, field, TRACK, toy, toySession, type SessionReadValue, type ToyLog } from '../learn/support.ts';

/** The track's pooled value as a driver toy reads it (an upstream read, so the fold's secants and totals matter). */
const minusTrack = (read: SessionReadValue): number => {
  const v = read(TRACK, 'toy.track');
  return v !== undefined && v.value.known ? v.value.value - 1000 : 0;
};

/**
 * The world's options: the driver toy reading the track (`withReads`); a downstream toy reading the drivers' session
 * values (`levelReader`); every toy's `subtract` removing only its statistic's last entries (`tail`: the shared
 * `dropTail`, as the real registry's list statistics; it throws on entries the statistic does not end with).
 */
export type ToysOptions = { withReads: boolean; levelReader?: boolean; tail?: boolean };

/**
 * Toys in chain order: the AI driver population, the track per race-length setting (kind 1, R68), the car, and the
 * drivers (kind 1) reading the track (`withReads`) and the population; with `levelReader` a track toy (kind 1) whose
 * `levelReads` name the drivers (so the drivers' session values are read, its own by nobody).
 */
export function toys(o: ToysOptions, log: ToyLog = []) {
  const subtract = o.tail === true ? ('tail' as const) : ('anywhere' as const);
  return {
    log,
    estimators: [
      toy({ id: 'toy-pop', key: 'toy.pop', who: 'aiPopulation', log, subtract }),
      toy({ id: 'toy-track', key: 'toy.track', who: 'track', log, subtract, perSetting: true, discount: 'identity' }),
      toy({ id: 'toy-car', key: 'toy.car', who: 'car', log, subtract, discount: 'identity' }),
      toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, subtract, reads: ['toy-pop', 'toy-track'], ...(o.withReads && { minus: minusTrack }) }),
      ...(o.levelReader === true ? [toy({ id: 'toy-lvl', key: 'toy.lvl', who: 'track', log, subtract, reads: ['toy-pace'], levelReads: ['toy-pace'], discount: 'identity' })] : []),
    ] as Estimator<unknown>[],
    entries: [
      entry('toy.pop', 'driver', { estimator: 'toy-pop', holder: AI_POP }),
      entry('toy.track', 'track', { estimator: 'toy-track', kind: 1, conditions: ['raceLength'] }),
      entry('toy.car', 'car', { estimator: 'toy-car' }),
      entry('toy.pace', 'driver', { estimator: 'toy-pace', kind: 1 }),
      ...(o.levelReader === true ? [entry('toy.lvl', 'track', { estimator: 'toy-lvl', kind: 1 })] : []),
    ],
  };
}

/**
 * `n` rounds of a practice and a race (settings full and short in turn), `ones` rounds of a single race, and one open
 * round (a race of it not stored complete: predicted, never learned from); every session a different age, the newest a
 * race of round 0; a person in every other round.
 */
export function world(n: number, ones: number, o: { person: boolean }): ChainSession[] {
  const out: ChainSession[] = [];
  for (let r = 0; r < n; r += 1) {
    const rl: RaceLength = r % 2 === 0 ? 'full' : 'short';
    const person = o.person && r % 2 === 1 ? 1060 + r : null;
    out.push(
      toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, raceLength: rl, daysOld: 7 * r + 3, slots: field({ base: 1000 + 4 * r, wobble: 2, person }) }),
      toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, raceLength: rl, daysOld: 7 * r, slots: field({ base: 1005 + 4 * r, wobble: 2, person }) }),
    );
  }
  for (let k = 0; k < ones; k += 1) {
    out.push(toySession({ uid: 500 + k, kind: 'race', round: `one${k}`, raceLength: 'full', daysOld: 11 * k + 5, slots: field({ base: 990 + 3 * k, wobble: 2 }) }));
  }
  out.push(toySession({ uid: 900, kind: 'race', round: 'open', open: true, raceLength: 'full', daysOld: 1, slots: field({ base: 1010, wobble: 2 }) }));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The level world (task CHECKLEVEL: the held-out check reads each held-out session's own level)

/** The level toy's entry: the track's lap level (kind 1, so it holds session values; its range wide enough for lap times). */
export const LEVEL_KEY = 'toy.base';
/** The downstream toy's entry: each driver's lap less its session's track level (as tyre-warmup reads session-levels). */
export const WARM_KEY = 'toy.warm';

/** The track level the downstream toy subtracts: the read at the lap's session (a `levelReads` read, R40). */
const minusLevel = (read: SessionReadValue, _profile: string, _rl: RaceLength | 'unknown', session: Parameters<SessionReadValue>[2]): number => {
  const v = read(TRACK, LEVEL_KEY, session);
  return v !== undefined && v.value.known ? v.value.value : 0;
};

/**
 * Two toys in chain order: `toy-base`, the track's lap level (kind 1, no reads); `toy-warm`, each driver's lap less the
 * track level read at its session (`levelReads: ['toy-base']`).
 */
export function levelToys(log: ToyLog = []) {
  return {
    log,
    estimators: [
      toy({ id: 'toy-base', key: LEVEL_KEY, who: 'track', log, discount: 'identity' }),
      toy({ id: 'toy-warm', key: WARM_KEY, who: 'driver', log, reads: ['toy-base'], levelReads: ['toy-base'], minus: minusLevel }),
    ] as Estimator<unknown>[],
    entries: [entry(LEVEL_KEY, 'track', { estimator: 'toy-base', kind: 1, range: [0, 4000] }), entry(WARM_KEY, 'driver', { estimator: 'toy-warm' })],
  };
}

/** The planted driver offsets from their session's track level (AI drivers 1–3; the person). */
export const PLANTED = { ai: [-20, 0, 20] as const, person: 30 } as const;

/** The one session at its own level: round `hi`'s race, its laps 100 ms above every other session's (its practice's too). */
export const HI_RACE = 1000 + 92;
export const HI_LEVEL = 1100;

/**
 * `n` rounds of a practice and a race at track level ≈ 1000 (a few ms apart), and round `hi`: a practice at 1000 and a
 * race at `HI_LEVEL` (the track's only session at that level); every AI driver at its planted offset, a person in every
 * session at its offset (so the human stage reads the AI stage's session values, B13FIX).
 */
export function levelWorld(n: number): ChainSession[] {
  const slots = (base: number) => field({ base, offsets: PLANTED.ai, wobble: 2, person: base + PLANTED.person });
  const out: ChainSession[] = [];
  for (let r = 0; r < n; r += 1) {
    out.push(
      toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, daysOld: 7 * r + 3, slots: slots(1000 + 2 * r) }),
      toySession({ uid: 10 * r + 2, kind: 'race', round: `r${r}`, daysOld: 7 * r, slots: slots(1001 + 2 * r) }),
    );
  }
  out.push(
    toySession({ uid: 91, kind: 'practice', round: 'hi', daysOld: 2, slots: slots(1000) }),
    toySession({ uid: 92, kind: 'race', round: 'hi', daysOld: 1, slots: slots(HI_LEVEL) }),
  );
  return out;
}

/**
 * What a fold worker thread builds (`FoldWork.moduleHref`'s export): the chain's input over the toys of `args` (the
 * level toys with `level`), without its sessions (handed over as data) and its statistics cache.
 */
export function chainWork(args: ToysOptions & { level?: boolean }): Omit<ChainInput, 'sessions' | 'stats'> {
  const { sessions: _sessions, stats: _stats, ...rest } = chainInput({ ...(args.level === true ? levelToys() : toys(args)), sessions: [] });
  return rest;
}
