// Race mode first (run5 revision §1, review 3 N1; R88) and D3 (race mode is learned whenever a race's round has a push
// session). With races observing their own levels, the guard that kept race mode out of E and the driver levels is
// order: in each stage race mode (it reads push-session levels only, `levelsAt: 'roundPush'`) runs before any race's
// session value of a level is formed, and every race observation subtracts that stage's learned race mode. A race's E
// and driver levels are then push-equivalent: a race-day shift comes back, race mode never twice.
//
// Toys first (the chain's order, `support.ts`), then the real `driver-pace.race-mode` through the real chain (D3).
// Synthetic sessions only, no data dir, no profile file, no storage (C84); every planted number is this file's own.
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES, DRIVER_PACE_ESTIMATORS } from '@pitwall/analysis';
import { LEARN_HYPER_DEFAULTS, type ProfileId, type SessionRef } from '@pitwall/domain';
import { createRng, type DeepReadonly, type Estimator, type ReadValue } from '@pitwall/engine/readers';
import { AI_POPULATION, CTX as ANALYSIS_CTX, MODE, simulateRaceMode } from '../../../../../packages/analysis/test/driver-pace/support.ts';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { runChain, type ChainSession } from '../../../src/profiles/learn/chain.ts';
import { AI_POP, chainInput, declaredOf, entry, field, num, recordingCache, sessionRef, toy, toySession, TRACK, type ToyLog } from './support.ts';

const nameOf = (uid: number): string => heldName(sessionRef(uid));
/** A toy session is a race when its uid ends in 3 (`rounds` below: practice 1, qualifying 2, race 3). */
const isRace = (s: DeepReadonly<SessionRef>): boolean => Number(s.sessionUid) % 10 === 3;

/** Each round's push pace, its race-day shift (centred over the rounds) and the planted race mode (ms, toys). */
const PUSH = [1000, 1040, 980, 990];
const RACE_DAY = [30, -30, 15, -15];
const PLANTED_MODE = 100;

/**
 * The shape of `session-levels.levels` → `driver-pace.race-mode`: `toy-level` is the track's level (as `T`, kind 1,
 * taught by push sessions), a race's observation net of race mode (its `subtracts`); `toy-mode` is the field's race
 * mode (on the AI driver population), the race's laps against the round's push level (`levelsAt: 'roundPush'`).
 */
function modeWorld(log: ToyLog) {
  const estimators = [
    toy({
      id: 'toy-level',
      key: 'toy.level',
      who: 'track',
      log,
      subtracts: ['toy.mode'],
      minus: (read, _p, _rl, session) => (isRace(session) ? num(read(AI_POP, 'toy.mode')) : 0),
    }),
    toy({ id: 'toy-mode', key: 'toy.mode', who: 'aiPopulation', log, reads: ['toy-level'], levelReads: ['toy-level'], levelsAt: 'roundPush', minus: (read, _p, _rl, session) => num(read(TRACK, 'toy.level', session)) }),
    // a reader of the level's session values (every term downstream of T), so the chain forms them
    toy({ id: 'toy-r', key: 'toy.r', who: 'car', log, reads: ['toy-level'], levelReads: ['toy-level'] }),
  ];
  const entries = [
    entry('toy.level', 'track', { estimator: 'toy-level', kind: 1, teaches: ['practice', 'qualifying'], range: [-4000, 4000] }),
    entry('toy.mode', 'driver', { estimator: 'toy-mode', holder: AI_POP, teaches: ['race'], value: 0, spread: 50 }),
    entry('toy.r', 'car', { estimator: 'toy-r' }),
  ];
  const sessions = PUSH.flatMap((push, i) => {
    const r = i + 1;
    return [
      toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, slots: field({ base: push, wobble: 1 }) }),
      toySession({ uid: 10 * r + 2, kind: 'qualifying', round: `r${r}`, slots: field({ base: push, wobble: 1 }) }),
      toySession({ uid: 10 * r + 3, kind: 'race', round: `r${r}`, slots: field({ base: push + (RACE_DAY[i] as number) + PLANTED_MODE, wobble: 1 }) }),
    ];
  });
  return { estimators, entries, sessions };
}

describe('race mode first (run5 revision §1, review 3 N1; R88)', () => {
  it('race mode recovers its planted value from races against their rounds\' push levels', () => {
    const { estimators, entries, sessions } = modeWorld([]);
    const result = runChain(chainInput({ estimators, sessions, entries }));
    expect(num(result.values[AI_POP]?.['toy.mode'])).toBeCloseTo(PLANTED_MODE, -1);
  });

  it("a race's own level is push-equivalent: its race-day shift comes back, race mode subtracted once", () => {
    const { estimators, entries, sessions } = modeWorld([]);
    const result = runChain(chainInput({ estimators, sessions, entries }));
    PUSH.forEach((push, i) => {
      const race = nameOf(10 * (i + 1) + 3);
      const own = num(result.bySession[race]?.[TRACK]?.['toy.level']);
      const planted = push + (RACE_DAY[i] as number);
      // never the round's push level (the race unobserved), never the race's laps with race mode still in them
      expect(Math.abs(own - planted), `${race}: ${own} vs ${planted}`).toBeLessThan(8);
    });
  });

  it('the race mode a race observation subtracts is the stage\'s learned one, not the declared default', () => {
    const log: ToyLog = [];
    const { estimators, entries, sessions } = modeWorld(log);
    const result = runChain(chainInput({ estimators, sessions, entries }));
    const learned = num(result.values[AI_POP]?.['toy.mode']);
    const raceObserves = log.filter((c) => c.est === 'toy-level' && c.fn === 'observe' && c.sessions.length === 1 && isRace({ sessionUid: c.sessions[0]?.split('/')[0] ?? '', weekendId: '' }));
    expect(raceObserves.length).toBeGreaterThan(0);
    for (const c of raceObserves) {
      if (c.fn !== 'observe') continue;
      const modes = c.read.filter((r) => r.profile === AI_POP && r.key === 'toy.mode').map((r) => num(r.value));
      expect(modes.length).toBeGreaterThan(0);
      expect(modes.some((m) => m === learned), `${c.sessions[0]} reads race mode ${modes.join(', ')}, learned ${learned}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// D3 with the real `driver-pace.race-mode` (and the real `driver-pace.offset`), every other read a stand-in

const realOf = (id: string): Estimator<unknown> => {
  const e = (DRIVER_PACE_ESTIMATORS as readonly Estimator<unknown>[]).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id}`);
  return e;
};

/** A registered estimator that learns nothing (so every read it stands for is the snapshot's planted value). */
const standIn = (id: string): Estimator<unknown> => ({
  id,
  unit: 'stand-in',
  entries: [],
  isolatedBy: 'nothing: a stand-in that learns no value',
  reads: [],
  kind: 'quick',
  version: 1,
  parents: {},
  measure: () => [],
  empty: [],
  combine: (a: unknown) => a,
  subtract: (a: unknown) => a,
  discount: (a: unknown) => a,
  estimate: () => ({}),
  fromValue: () => [],
  observe: () => ({ values: {}, blocks: [] }),
});

describe('D3: race mode is learned whenever a race\'s round has a push session (run5 revision D3)', () => {
  it('two rounds of practice, qualifying and race: the AI driver population\'s race mode is learned, near the planted field mode', () => {
    const sim = simulateRaceMode(createRng(4401));
    const mode = realOf('driver-pace.race-mode');
    const offset = realOf('driver-pace.offset');
    const ids = new Set([mode.id, offset.id]);
    const stands = [...new Set([...offset.reads, ...mode.reads])].filter((id) => !ids.has(id)).map(standIn);
    const fallback = declaredOf(ALL_ENTRIES);
    const declared: ReadValue = (profile, key) => sim.values?.[profile]?.[key] ?? fallback(profile, key);
    const sessions: ChainSession[] = sim.sessions.map((slice) => ({ ref: slice.ref as SessionRef, slice, round: slice.round, open: false, gameVersion: null }));
    const result = runChain({
      estimators: [...stands, offset, mode],
      sessions,
      hyper: LEARN_HYPER_DEFAULTS,
      excluded: () => false,
      declared,
      ctx: { ...ANALYSIS_CTX, hyper: LEARN_HYPER_DEFAULTS },
      stats: recordingCache(),
      entries: ALL_ENTRIES,
      rulesVersion: 'rules-d3',
    });
    const v = result.values[AI_POPULATION as ProfileId]?.[MODE];
    expect(v, 'the population has a race mode').toBeDefined();
    expect(result.noData, 'race mode is learned, not its parent').not.toContain(`${AI_POPULATION}|${MODE}`);
    expect(v?.source.kind).toBe('learned');
    const truth = sim.truth[AI_POPULATION]?.[MODE] as number;
    // the planted field mode comes back, not shrunk toward the declared 0
    expect(Math.abs(num(v) - truth), `learned ${num(v)} vs planted ${truth}`).toBeLessThan(0.005);
  });
});
