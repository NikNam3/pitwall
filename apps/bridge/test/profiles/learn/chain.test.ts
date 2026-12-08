// The chain runner (race model Plan 2 Task M7a; design §9, math §8.1, §9; C32, C62a, C86; R16, R26, R33, R37, R44,
// R46, R51, R53, R54, R57, R63, R64; reviews C7, F3, I5). One run over synthetic stored sessions fits every profile:
// the AI stage in chain order on AI-driven frames, then the human stage with every AI-stage value fixed. Toy estimators
// (`support.ts`) log every call, so each test sees what the runner handed them. Synthetic sessions only, no data dir,
// no profile file, no storage (C84). Values are planted in the toys' samples and checked to come back; no research
// number is pinned.
import { describe, expect, it } from 'vitest';
import { ActualCompound, LEARN_HYPER_DEFAULTS, type EntryDeclaration, type LearnHyper, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { Estimator, ProfileValues } from '@pitwall/engine/readers';
import { pv } from '../../../../../packages/engine/test/support/profile-values.ts';
import { compoundCode } from '../../../src/profiles/basis/slots-association.ts';
import { heldName } from '../../../src/profiles/check/held-out.ts';
import { runChain, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import {
  AI,
  AI_POP,
  callsOf,
  chainInput,
  entry,
  field,
  laps,
  num,
  PERSON,
  recordingCache,
  ref,
  sessionRef,
  toy,
  toySession,
  TRACK,
  withoutDates,
  type Read,
  type ToyLog,
  type ToySlot,
} from './support.ts';

const run = (o: Parameters<typeof chainInput>[0]): ChainResult => runChain(chainInput(o));
const nameOf = (uid: number, weekend = 'w1'): string => heldName(sessionRef(uid, weekend));

/** Every value of `values` outside the person's profile and driver defaults (the AI stage's and the shared ones). */
const notHuman = (values: ProfileValues): ProfileValues =>
  Object.fromEntries(Object.entries(withoutDates(values)).filter(([p]) => !p.startsWith('driver:person:') && p !== 'driver:defaults'));

/** The reads of `reads` that asked for `profile`'s `key`. */
const readsOf = (reads: readonly Read[], profile: ProfileId, key: string): Read[] => reads.filter((r) => r.profile === profile && r.key === key);

/** Whether `v` is the declared default `value ± spread` (or absent: nothing learned, so resolution gives the declared default). */
const keptDeclared = (v: ProfileValue | undefined, value: number, spread: number): boolean =>
  v === undefined || (v.value.known && v.value.value === value && v.total === spread && v.source.kind !== 'learned');

describe('runChain: learning twice (C86; R33)', () => {
  it('a second learn with nothing new changes nothing, τs included', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, ownTau: true });
    const entries = [entry('toy.pace', 'driver', { estimator: 'toy-pace', kind: 1 })];
    const sessions = [1, 2, 3].map((uid) => toySession({ uid, daysOld: uid * 10, slots: field({ person: 1100, offsets: [0, 5 * uid, -3] }) }));
    const stats = recordingCache();
    const first = run({ estimators: [e], sessions, entries, stats });
    const measured = callsOf(log, 'toy-pace', 'measure').length;
    const second = run({ estimators: [e], sessions, entries, stats });
    expect(withoutDates(second.values)).toEqual(withoutDates(first.values));
    // τs included: the toy's own τs and every generated τ the run saves
    expect(second.values[AI[0] as ProfileId]?.['toy.pace.tauSession']).toBeDefined();
    expect(second.values[PERSON]?.['toy.pace.tauRound']).toBeDefined();
    for (const name of Object.keys(first.bySession)) expect(withoutDates(second.bySession[name] ?? {})).toEqual(withoutDates(first.bySession[name] ?? {}));
    // nothing new: no statistic measured again (C32)
    expect(callsOf(log, 'toy-pace', 'measure')).toHaveLength(measured);
  });

  it('the prior is the declared parent: learning twice over the same sessions gives the same values and spreads', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log });
    const entries = [entry('toy.pace', 'driver', { estimator: 'toy-pace', value: 900, spread: 50 })];
    const sessions = [1, 2].map((uid) => toySession({ uid, slots: field({ person: 1100 }) }));
    const first = run({ estimators: [e], sessions, entries });
    // every prior the estimate read is a declared default (C86: never a learned value, this run's or an earlier one's)
    const priors = callsOf(log, 'toy-pace', 'estimate').flatMap((c) => c.prior);
    expect(priors.length).toBeGreaterThan(0);
    for (const p of priors) expect(p.value === undefined || p.value.source.kind === 'declared').toBe(true);
    // the AI drivers' parent is the AI population's declared value, the person's driver defaults'
    expect(readsOf(priors, AI_POP, 'toy.pace').some((r) => r.value !== undefined && num(r.value) === 900)).toBe(true);
    expect(readsOf(priors, 'driver:defaults', 'toy.pace').some((r) => r.value !== undefined && num(r.value) === 900)).toBe(true);
    const second = run({ estimators: [e], sessions, entries });
    expect(withoutDates(second.values)).toEqual(withoutDates(first.values));
  });
});

describe('runChain: age weights through discount (R16, R26; math §9.6)', () => {
  it('a session 365 days older than the newest weighs 0.5 for AI frames and 0.06 for human frames (half-lives 365, 90)', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log });
    const entries = [entry('toy.pace', 'driver', { estimator: 'toy-pace' })];
    const sessions = [toySession({ uid: 1, daysOld: 0, slots: field({ person: 1100 }) }), toySession({ uid: 2, daysOld: 365, slots: field({ person: 1100 }) })];
    run({ estimators: [e], sessions, entries, hyper: { ...LEARN_HYPER_DEFAULTS, halfLifeAiDays: 365, halfLifeHumanDays: 90 } });
    const discounts = callsOf(log, 'toy-pace', 'discount');
    const factor = (session: string, human: boolean): number[] => discounts.filter((c) => c.session === session && c.human === human).map((c) => c.factor);
    expect(factor(nameOf(2), false).length).toBeGreaterThan(0);
    for (const f of factor(nameOf(2), false)) expect(f).toBeCloseTo(0.5, 6);
    expect(factor(nameOf(2), true).length).toBeGreaterThan(0);
    for (const f of factor(nameOf(2), true)) expect(f).toBeCloseTo(0.5 ** (365 / 90), 6);
    expect(0.5 ** (365 / 90)).toBeCloseTo(0.06, 2);
    // the newest session is the age reference (R26): weight 1, called all the same
    for (const human of [false, true]) {
      expect(factor(nameOf(1), human).length).toBeGreaterThan(0);
      for (const f of factor(nameOf(1), human)) expect(f).toBeCloseTo(1, 9);
    }
  });

  it('track, car and tyre values are unweighted: their estimators\' identity discount is called, never skipped', () => {
    const log: ToyLog = [];
    const estimators = (['track', 'car', 'tyre'] as const).map((who) => toy({ id: `toy-${who}`, key: `toy.${who}`, who, log, discount: 'identity' }));
    const entries = (['track', 'car', 'tyre'] as const).map((who) => entry(`toy.${who}`, who, { estimator: `toy-${who}` }));
    const at = (oldDays: number) => [toySession({ uid: 1, daysOld: 0, slots: field({ base: 1000 }) }), toySession({ uid: 2, daysOld: oldDays, slots: field({ base: 1200 }) })];
    const aged = run({ estimators, sessions: at(730), entries });
    const fresh = run({ estimators, sessions: at(0), entries });
    expect(withoutDates(aged.values)).toEqual(withoutDates(fresh.values));
    // equal weights: the mean of both sessions' laps
    expect(num(aged.values[TRACK]?.['toy.track'])).toBeCloseTo(1100, 0);
    for (const who of ['track', 'car', 'tyre']) {
      const called = new Set(callsOf(log, `toy-${who}`, 'discount').map((c) => c.session));
      expect(called).toEqual(new Set([nameOf(1), nameOf(2)]));
    }
  });

  it('a new session changes the weights, never a cached statistic', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log });
    const entries = [entry('toy.pace', 'driver', { estimator: 'toy-pace' })];
    const stats = recordingCache();
    const older = [toySession({ uid: 1, daysOld: 100, slots: field() }), toySession({ uid: 2, daysOld: 200, slots: field() })];
    run({ estimators: [e], sessions: older, entries, stats });
    const cached = new Map(stats.map);
    const before = log.length;
    run({ estimators: [e], sessions: [...older, toySession({ uid: 3, daysOld: 0, slots: field() })], entries, stats });
    const after = log.slice(before);
    // only the new session is measured (R37); every cached statistic is kept as it was
    const measured = after.filter((c) => c.fn === 'measure');
    expect(measured.length).toBeGreaterThan(0);
    for (const c of measured) expect(c.fn === 'measure' && c.session).toBe(nameOf(3));
    expect(stats.sets.length).toBe(cached.size + measured.length);
    for (const [key, stat] of cached) expect(stats.map.get(key)).toBe(stat);
    // the weights moved: session 1 was the newest (weight 1), now 100 days older than session 3
    const factors = after.flatMap((c) => (c.fn === 'discount' && c.session === nameOf(1) && !c.human ? [c.factor] : []));
    expect(factors.length).toBeGreaterThan(0);
    for (const f of factors) expect(f).toBeCloseTo(0.5 ** (100 / 365), 9);
  });

  it('E8: an old lobby at 365 days halves its pull on δ_diff and τ_W and leaves T unchanged (R51, R53)', () => {
    const sessions = (oldDays: number, person: number | null = null) => [
      toySession({ uid: 1, daysOld: 0, slots: field({ base: 1000, wobble: 0, person }) }),
      toySession({ uid: 2, daysOld: oldDays, slots: field({ base: 1300, wobble: 0, person }) }),
    ];
    const old = run({ estimators: [e8Toy()], sessions: sessions(365), entries: E8_ENTRIES });
    // step 1 weighted (AI frames, 0.5 for the old lobby), step 2 not
    expect(num(old.values[AI_POP]?.['toy.deltaDiff'])).toBeCloseTo((1000 + 0.5 * 1300) / 1.5, 6);
    expect(num(old.values['track:population']?.['toy.tauW'])).toBeCloseTo((1000 + 0.5 * 1300) / 1.5, 6);
    expect(num(old.values[TRACK]?.['toy.T'])).toBeCloseTo(1150, 6);
    const fresh = run({ estimators: [e8Toy()], sessions: sessions(0), entries: E8_ENTRIES });
    expect(num(fresh.values[AI_POP]?.['toy.deltaDiff'])).toBeCloseTo(1150, 6);
    expect(num(fresh.values[TRACK]?.['toy.T'])).toBeCloseTo(1150, 6);
  });
});

describe('runChain: the cut (R44, R46, R54; math §9.4)', () => {
  const cutToys = (log: ToyLog) => ({
    estimators: [
      toy({ id: 'toy-pop', key: 'toy.pop', who: 'aiPopulation', log }),
      toy({ id: 'toy-track', key: 'toy.track', who: 'track', log }),
      toy({ id: 'toy-car', key: 'toy.car', who: 'car', log }),
      toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log, reads: ['toy-pop', 'toy-track', 'toy-car'] }),
    ],
    entries: [
      entry('toy.pop', 'driver', { estimator: 'toy-pop', holder: AI_POP }),
      entry('toy.track', 'track', { estimator: 'toy-track' }),
      entry('toy.car', 'car', { estimator: 'toy-car' }),
      entry('toy.pace', 'driver', { estimator: 'toy-pace' }),
    ],
  });

  it('AI stage before humans: a person\'s laps move no AI value', () => {
    const at = (person: number) => {
      const log: ToyLog = [];
      // a handover too: slot 0's human drives from lap 3 on
      const slots: ToySlot[] = [...field({ person }), { ai: 'driver:ai:9', human: PERSON, humanFrom: 3, laps: [...laps(3, 1000, 3), ...laps(3, person, 3)] }];
      return run({ ...cutToys(log), sessions: [1, 2].map((uid) => toySession({ uid, slots })) });
    };
    const slow = at(1100);
    const fast = at(5000);
    expect(notHuman(fast.values)).toEqual(notHuman(slow.values));
    expect(num(fast.values[PERSON]?.['toy.pace'])).not.toBeCloseTo(num(slow.values[PERSON]?.['toy.pace']), 0);
  });

  it('the AI stage hands each estimator the slices with their AI role frames only, the human stage with every car\'s role frames (the AI ones as reference context; B12FIX)', () => {
    const log: ToyLog = [];
    run({ ...cutToys(log), sessions: [toySession({ uid: 1, slots: field({ person: 1100 }) })] });
    const measures = callsOf(log, 'toy-pace', 'measure');
    // one AI-stage statistic without human frames, one human-stage statistic with them (the toy logs whether the slice held any)
    expect(measures.some((c) => !c.human)).toBe(true);
    expect(measures.some((c) => c.human)).toBe(true);
    // in chain order: every AI-stage estimate before any human-stage one
    const estimates = log.filter((c) => c.fn === 'estimate');
    const firstHuman = estimates.findIndex((c) => c.fn === 'estimate' && c.human);
    expect(firstHuman).toBeGreaterThan(0);
    expect(estimates.slice(firstHuman).every((c) => c.fn === 'estimate' && c.human)).toBe(true);
    expect([...new Set(estimates.slice(0, firstHuman).map((c) => c.est))]).toEqual(['toy-pop', 'toy-track', 'toy-car', 'toy-pace']);
  });

  it('the human stage reads δ_diff and race mode as the AI stage learned them; human laps never move δ_diff (R54)', () => {
    const at = (person: number) => {
      const log: ToyLog = [];
      const estimators = [
        toy({ id: 'toy-diff', key: 'toy.deltaDiff', who: 'aiPopulation', log }),
        toy({ id: 'toy-mode', key: 'toy.raceMode', who: 'aiPopulation', log, reads: ['toy-diff'] }),
        toy({
          id: 'toy-pace',
          key: 'toy.pace',
          who: 'driver',
          log,
          reads: ['toy-diff', 'toy-mode'],
          minus: (read) => num(read(AI_POP, 'toy.deltaDiff')) + num(read(AI_POP, 'toy.raceMode')),
        }),
      ];
      const entries = [
        entry('toy.deltaDiff', 'driver', { estimator: 'toy-diff', holder: AI_POP, frames: 'ai' }),
        entry('toy.raceMode', 'driver', { estimator: 'toy-mode', holder: AI_POP }),
        entry('toy.pace', 'driver', { estimator: 'toy-pace' }),
      ];
      const result = run({ estimators, sessions: [1, 2].map((uid) => toySession({ uid, slots: field({ base: 1000, person, wobble: 0 }) })), entries });
      return { result, log };
    };
    const { result, log } = at(1100);
    const diff = num(result.values[AI_POP]?.['toy.deltaDiff']);
    const mode = num(result.values[AI_POP]?.['toy.raceMode']);
    expect(diff).toBeCloseTo(1000, 3);
    const human = callsOf(log, 'toy-pace', 'estimate').filter((c) => c.human);
    expect(human.length).toBeGreaterThan(0);
    // read at their learned values (a secant moves a read by its own spread, math §8.1), never at a declared default
    const near = (reads: readonly Read[], learned: number, own: number): boolean => reads.every((r) => Math.abs(num(r.value) - learned) <= 3 * own);
    const d = human.flatMap((c) => readsOf(c.read, AI_POP, 'toy.deltaDiff'));
    const m = human.flatMap((c) => readsOf(c.read, AI_POP, 'toy.raceMode'));
    expect(d.some((r) => num(r.value) === diff)).toBe(true);
    expect(m.some((r) => num(r.value) === mode)).toBe(true);
    expect(near(d, diff, result.values[AI_POP]?.['toy.deltaDiff']?.own ?? 0)).toBe(true);
    expect(near(m, mode, result.values[AI_POP]?.['toy.raceMode']?.own ?? 0)).toBe(true);
    expect(num(result.values[PERSON]?.['toy.pace'])).toBeCloseTo(1100 - diff - mode, 3);
    // R54: human laps never move δ_diff
    expect(num(at(5000).result.values[AI_POP]?.['toy.deltaDiff'])).toBe(diff);
  });

  it('an AI-stage observation reads no value learned later in its stage and no previous run\'s value; the human stage reads it learned', () => {
    const log: ToyLog = [];
    const estimators = [
      toy({ id: 'toy-a', key: 'toy.a', who: 'driver', log, subtracts: ['toy.later'], minus: (read) => num(read(AI_POP, 'toy.later')) }),
      toy({ id: 'toy-b', key: 'toy.later', who: 'aiPopulation', log, reads: ['toy-a'] }),
    ];
    const entries = [entry('toy.a', 'driver', { estimator: 'toy-a' }), entry('toy.later', 'driver', { estimator: 'toy-b', holder: AI_POP, value: 7 })];
    const sessions = [1, 2].map((uid) => toySession({ uid, slots: field({ base: 1000, person: 1100 }) }));
    const stats = recordingCache();
    const first = run({ estimators, sessions, entries, stats });
    const learned = num(first.values[AI_POP]?.['toy.later']);
    expect(learned).not.toBeCloseTo(7, 0);
    const second = run({ estimators, sessions, entries, stats });
    expect(num(second.values[AI_POP]?.['toy.later'])).toBe(learned);
    const aiReads = log.filter((c) => c.est === 'toy-a' && (c.fn === 'estimate' || c.fn === 'observe') && !c.human).flatMap((c) => ('read' in c ? c.read : []));
    const later = readsOf(aiReads, AI_POP, 'toy.later');
    expect(later.length).toBeGreaterThan(0);
    // both runs' AI stage: the declared default (a secant may move it by its own spread), never this run's later value
    // nor the first run's
    expect(later.some((r) => num(r.value) === 7 && r.value?.source.kind === 'declared')).toBe(true);
    for (const r of later) expect(num(r.value)).not.toBe(learned);
    const humanReads = callsOf(log, 'toy-a', 'estimate').filter((c) => c.human).flatMap((c) => c.read);
    const fixed = readsOf(humanReads, AI_POP, 'toy.later');
    expect(fixed.some((r) => num(r.value) === learned)).toBe(true);
    for (const r of fixed) expect(num(r.value)).not.toBe(7);
  });
});

describe('runChain: which sessions teach (design §9; R6, R58; C62a)', () => {
  it('E and the driver levels learn from push sessions only', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-level', key: 'toy.level', who: 'driver', log });
    const entries = [entry('toy.level', 'driver', { estimator: 'toy-level', kind: 1, teaches: ['practice', 'qualifying'] })];
    const round = (uid: number, kind: 'practice' | 'qualifying' | 'race', base: number) => toySession({ uid, kind, round: 'r1', slots: field({ base, wobble: 0 }) });
    const result = run({ estimators: [e], sessions: [round(1, 'practice', 1000), round(2, 'qualifying', 1000), round(3, 'race', 1400)], entries });
    expect(num(result.values[AI[0] as ProfileId]?.['toy.level'])).toBeCloseTo(1000, 3);
    for (const c of callsOf(log, 'toy-level', 'estimate')) expect(c.sessions).not.toContain(nameOf(3));
  });

  it('an entry never learns from a session kind outside its teaches', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-mode', key: 'toy.mode', who: 'driver', log });
    const entries = [entry('toy.mode', 'driver', { estimator: 'toy-mode', teaches: ['race'] })];
    const result = run({
      estimators: [e],
      sessions: [toySession({ uid: 1, kind: 'practice', slots: field({ base: 700, wobble: 0 }) }), toySession({ uid: 2, kind: 'race', slots: field({ base: 1000, wobble: 0 }) })],
      entries,
    });
    expect(num(result.values[AI[1] as ProfileId]?.['toy.mode'])).toBeCloseTo(1000, 3);
    for (const c of callsOf(log, 'toy-mode', 'estimate')) expect(c.sessions).toEqual([nameOf(2)]);
  });

  it('an open round\'s session is never learned from', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-track', key: 'toy.track', who: 'track', log });
    const entries = [entry('toy.track', 'track', { estimator: 'toy-track' })];
    const closed = toySession({ uid: 1, slots: field({ base: 1000, wobble: 0 }) });
    const open = toySession({ uid: 2, round: 'r-open', open: true, slots: field({ base: 1500, wobble: 0 }) });
    const result = run({ estimators: [e], sessions: [closed, open], entries });
    expect(num(result.values[TRACK]?.['toy.track'])).toBeCloseTo(1000, 3);
    for (const c of callsOf(log, 'toy-track', 'estimate')) expect(c.sessions).not.toContain(nameOf(2));
  });

  it('an equal-car session teaches only driver values', () => {
    const log: ToyLog = [];
    const estimators = [toy({ id: 'toy-car', key: 'toy.car', who: 'car', log }), toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log })];
    const entries = [entry('toy.car', 'car', { estimator: 'toy-car' }), entry('toy.pace', 'driver', { estimator: 'toy-pace' })];
    const normal = toySession({ uid: 1, slots: field({ base: 1000, wobble: 0 }) });
    const equal = toySession({ uid: 2, equalCars: true, slots: field({ base: 1200, wobble: 0 }) });
    const result = run({ estimators, sessions: [normal, equal], entries });
    expect(num(result.values['car:0']?.['toy.car'])).toBeCloseTo(1000, 3);
    expect(num(result.values[AI[0] as ProfileId]?.['toy.pace'])).toBeCloseTo(1100, 3);
    for (const c of callsOf(log, 'toy-car', 'estimate')) expect(c.sessions).not.toContain(nameOf(2));
  });

  it('a session excluded for one profile teaches that profile nothing and every other profile as before', () => {
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log: [] });
    const entries = [entry('toy.pace', 'driver', { estimator: 'toy-pace' })];
    const sessions = [toySession({ uid: 1, slots: field({ base: 1000, wobble: 0 }) }), toySession({ uid: 2, slots: field({ base: 1200, wobble: 0 }) })];
    const result = run({ estimators: [e], sessions, entries, excluded: (profile, r) => profile === AI[0] && heldName(r) === nameOf(2) });
    expect(num(result.values[AI[0] as ProfileId]?.['toy.pace'])).toBeCloseTo(1000, 3);
    expect(num(result.values[AI[1] as ProfileId]?.['toy.pace'])).toBeCloseTo(1100, 3);
  });

  it('a wet lap teaches no slick value', () => {
    const e = toy({ id: 'toy-slick', key: 'toy.slick', who: 'tyre', log: [], dryOnly: true });
    const entries = [entry('toy.slick', 'tyre', { estimator: 'toy-slick' })];
    const slots = field({ perCar: 6, wobble: 0 }).map((s) => ({ ...s, laps: [1000, 1000, 1000, 1400, 1400, 1400] }));
    const result = run({ estimators: [e], sessions: [toySession({ uid: 1, rainFromLap: 3, slots })], entries });
    expect(num(result.values[`tyre:${compoundCode(ActualCompound.C3)}`]?.['toy.slick'])).toBeCloseTo(1000, 3);
  });

  it('a deferred entry keeps its declared default', () => {
    const e = toy({ id: 'toy-def', key: 'toy.def', who: 'track', log: [] });
    const entries = [entry('toy.def', 'track', { estimator: 'toy-def', kind: 'deferred', value: 7, spread: 3 })];
    const result = run({ estimators: [e], sessions: [toySession({ uid: 1, slots: field({ base: 1000 }) })], entries });
    expect(keptDeclared(result.values[TRACK]?.['toy.def'], 7, 3)).toBe(true);
  });

  it('a wet lap changes no inter or wet value: every value of tyre:7, tyre:8 and trackCorrection.7|8 keeps its declared default (R31, R57; review F3)', () => {
    const estimators = [
      toy({ id: 'toy-tyre', key: 'toy.tyre', who: 'tyre', log: [] }),
      toy({ id: 'toy-corr7', key: 'wear-factors.trackCorrection.7', who: 'track', log: [] }),
      toy({ id: 'toy-corr8', key: 'wear-factors.trackCorrection.8', who: 'track', log: [] }),
    ];
    const entries = [
      entry('toy.tyre', 'tyre', { estimator: 'toy-tyre', value: 5, spread: 2000 }),
      entry('wear-factors.trackCorrection.7', 'track', { estimator: 'toy-corr7', value: 1, spread: 0.5 }),
      entry('wear-factors.trackCorrection.8', 'track', { estimator: 'toy-corr8', value: 1, spread: 0.5 }),
    ];
    const compounds = [ActualCompound.inter, ActualCompound.wet, ActualCompound.C3];
    const slots: ToySlot[] = AI.map((ai, slot) => ({ ai, laps: laps(6, 1200).map((y) => ({ y, compound: compounds[slot] as ActualCompound })) }));
    const result = run({ estimators, sessions: [toySession({ uid: 1, rainFromLap: 0, slots })], entries });
    expect(compoundCode(ActualCompound.inter)).toBe(7);
    expect(compoundCode(ActualCompound.wet)).toBe(8);
    for (const p of ['tyre:7', 'tyre:8']) {
      for (const [key, v] of Object.entries(result.values[p] ?? {})) expect(v.source.kind, `${p}|${key}`).not.toBe('learned');
      expect(keptDeclared(result.values[p]?.['toy.tyre'], 5, 2000)).toBe(true);
    }
    expect(keptDeclared(result.values[TRACK]?.['wear-factors.trackCorrection.7'], 1, 0.5)).toBe(true);
    expect(keptDeclared(result.values[TRACK]?.['wear-factors.trackCorrection.8'], 1, 0.5)).toBe(true);
    // the slick learns as ever
    expect(num(result.values[`tyre:${compoundCode(ActualCompound.C3)}`]?.['toy.tyre'])).toBeCloseTo(1200, -1);
  });
});

describe('runChain: the statistics cache (C32; review C7)', () => {
  it('a correction changes the statistics\' cache key', () => {
    const log: ToyLog = [];
    const e = toy({ id: 'toy-pace', key: 'toy.pace', who: 'driver', log });
    const entries = [entry('toy.pace', 'driver', { estimator: 'toy-pace' })];
    const stats = recordingCache();
    const asStored = toySession({ uid: 1, slots: field({ person: 1100 }) });
    const corrected = toySession({ uid: 1, slots: field({ person: 1100 }).map((s) => (s.human === PERSON ? { ...s, human: 'driver:person:q' } : s)) });
    run({ estimators: [e], sessions: [asStored], entries, stats });
    const once = callsOf(log, 'toy-pace', 'measure').length;
    run({ estimators: [e], sessions: [asStored], entries, stats });
    expect(callsOf(log, 'toy-pace', 'measure')).toHaveLength(once);
    const keys = new Set(stats.map.keys());
    const result = run({ estimators: [e], sessions: [corrected], entries, stats });
    expect(callsOf(log, 'toy-pace', 'measure').length).toBeGreaterThan(once);
    expect([...stats.map.keys()].some((k) => !keys.has(k))).toBe(true);
    expect(result.values['driver:person:q']?.['toy.pace']).toBeDefined();
    expect(result.values[PERSON]).toBeUndefined();
  });
});

describe('runChain: reads along the chain (R40, R44; review I5; math §8.1)', () => {
  it('a downstream observe reads its levelReads\' bySession and the other reads\' learned values', () => {
    const log: ToyLog = [];
    const estimators = [
      toy({ id: 'toy-u', key: 'toy.u', who: 'track', log }),
      toy({ id: 'toy-o', key: 'toy.o', who: 'car', log }),
      toy({
        id: 'toy-d',
        key: 'toy.d',
        who: 'driver',
        log,
        reads: ['toy-u', 'toy-o'],
        levelReads: ['toy-u'],
        minus: (read) => num(read(TRACK, 'toy.u')) + num(read('car:0', 'toy.o')),
      }),
      // a reader of toy-d's session values, so the chain computes them (only a levelReads-named estimator's are)
      toy({ id: 'toy-r', key: 'toy.r', who: 'track', log, reads: ['toy-d'], levelReads: ['toy-d'] }),
    ];
    const entries = [
      entry('toy.u', 'track', { estimator: 'toy-u', kind: 1 }),
      entry('toy.o', 'car', { estimator: 'toy-o' }),
      entry('toy.d', 'driver', { estimator: 'toy-d', kind: 1 }),
      entry('toy.r', 'track', { estimator: 'toy-r' }),
    ];
    const sessions = [1, 2, 3].map((uid) => toySession({ uid, slots: field({ base: 1000 + 30 * uid, wobble: 1 }) }));
    const result = run({ estimators, sessions, entries });
    const learnedU = num(result.values[TRACK]?.['toy.u']);
    const learnedO = num(result.values['car:0']?.['toy.o']);
    const observes = callsOf(log, 'toy-d', 'observe').filter((c) => c.sessions.length === 1 && !c.human);
    expect(observes.length).toBeGreaterThanOrEqual(3);
    const seen = new Set<number>();
    for (const name of [1, 2, 3].map((uid) => nameOf(uid))) {
      const own = num(result.bySession[name]?.[TRACK]?.['toy.u']);
      seen.add(own);
      const calls = observes.filter((c) => c.sessions[0] === name);
      expect(calls.length).toBeGreaterThan(0);
      // one observation at the values themselves (others may be a secant's, moved by a read's own spread)
      const atValues = calls.filter(
        (c) => readsOf(c.read, TRACK, 'toy.u').some((r) => num(r.value) === own) && readsOf(c.read, 'car:0', 'toy.o').some((r) => num(r.value) === learnedO),
      );
      expect(atValues.length, name).toBeGreaterThan(0);
      // never the level read's learned value in place of the session's
      for (const c of calls) for (const r of readsOf(c.read, TRACK, 'toy.u')) expect(num(r.value)).not.toBe(learnedU);
    }
    // the sessions' own values differ from each other and from the learned value: the test tells them apart
    expect(seen.size).toBe(3);
    expect(seen.has(learnedU)).toBe(false);
  });

  it('an estimator with levelReads gets each session\'s session value of them in estimate, the learned value of its other reads (E10 Q2 c; R38, R40; C62a)', () => {
    const log: ToyLog = [];
    const estimators = [
      toy({ id: 'toy-u', key: 'toy.u', who: 'track', log }),
      toy({ id: 'toy-o', key: 'toy.o', who: 'car', log }),
      toy({
        id: 'toy-d',
        key: 'toy.d',
        who: 'driver',
        log,
        reads: ['toy-u', 'toy-o'],
        levelReads: ['toy-u'],
        // each session's statistic reduced by the values read for that session
        minus: (read, _p, _rl, session) => num(read(TRACK, 'toy.u', session)) + num(read('car:0', 'toy.o', session)),
      }),
    ];
    const entries = [
      entry('toy.u', 'track', { estimator: 'toy-u', kind: 1 }),
      entry('toy.o', 'car', { estimator: 'toy-o' }),
      entry('toy.d', 'driver', { estimator: 'toy-d', kind: 1 }),
    ];
    const uids = [1, 2, 3];
    const sessions = uids.map((uid) => toySession({ uid, slots: field({ base: 1000 + 30 * uid, wobble: 1 }) }));
    const result = run({ estimators, sessions, entries });
    const learnedU = num(result.values[TRACK]?.['toy.u']);
    const learnedO = num(result.values['car:0']?.['toy.o']);
    const names = uids.map((uid) => nameOf(uid));
    const own = (name: string): number => num(result.bySession[name]?.[TRACK]?.['toy.u']);
    // the sessions' own values differ from each other and from the learned value: the test tells them apart
    expect(new Set(names.map(own)).size).toBe(3);
    for (const name of names) expect(own(name)).not.toBe(learnedU);
    const estimates = callsOf(log, 'toy-d', 'estimate').filter((c) => !c.human && c.sessions.length === uids.length);
    expect(estimates.length).toBeGreaterThan(0);
    // one estimate at the values themselves (others may be a secant's, moved by a read's own spread): each session's
    // statistic read the level's session value of that session, and the other read's learned value
    const atValues = estimates.filter(
      (c) =>
        names.every((name) => readsOf(c.read, TRACK, 'toy.u').some((r) => r.session === name && num(r.value) === own(name))) &&
        readsOf(c.read, 'car:0', 'toy.o').length > 0 &&
        readsOf(c.read, 'car:0', 'toy.o').every((r) => num(r.value) === learnedO),
    );
    expect(atValues.length).toBeGreaterThan(0);
    // a read naming a session never gets the level read's learned value in place of the session's
    for (const c of estimates) for (const r of readsOf(c.read, TRACK, 'toy.u')) if (r.session !== undefined) expect(num(r.value), r.session).not.toBe(learnedU);
  });

  it('race mode\'s observation reads the round level given the push sessions (its declared roundPush), never one push session\'s value, never the race\'s own (review I5; R88, review 3 N2)', () => {
    // ported (FIXRUN5 CHAIN): the round read is now race mode's declared `levelsAt: 'roundPush'`, no longer inferred from
    // `teaches`; the race's own session value of the level (R88) is a different value the read never takes
    const world = (raceBase: number) => {
      const log: ToyLog = [];
      const estimators = [
        toy({ id: 'toy-level', key: 'toy.level', who: 'driver', log }),
        toy({ id: 'toy-mode', key: 'toy.mode', who: 'driver', log, reads: ['toy-level'], levelReads: ['toy-level'], levelsAt: 'roundPush', minus: (read, p) => num(read(p, 'toy.level')) }),
        // a reader of toy-mode's session values, so the chain computes them (only a levelReads-named estimator's are)
        toy({ id: 'toy-r', key: 'toy.r', who: 'track', log, reads: ['toy-mode'], levelReads: ['toy-mode'] }),
      ];
      const entries = [
        entry('toy.level', 'driver', { estimator: 'toy-level', kind: 1, teaches: ['practice', 'qualifying'] }),
        entry('toy.mode', 'driver', { estimator: 'toy-mode', kind: 1, teaches: ['race'] }),
        entry('toy.r', 'track', { estimator: 'toy-r' }),
      ];
      // four rounds of practice, qualifying and race; round r1's push pace 40 above the others'
      const sessions = [1, 2, 3, 4].flatMap((r) => {
        const push = r === 1 ? 1040 : 1000;
        return [
          toySession({ uid: 10 * r + 1, kind: 'practice', round: `r${r}`, slots: field({ base: push, wobble: 2 }) }),
          toySession({ uid: 10 * r + 2, kind: 'qualifying', round: `r${r}`, slots: field({ base: push + 3, wobble: 2 }) }),
          toySession({ uid: 10 * r + 3, kind: 'race', round: `r${r}`, slots: field({ base: raceBase, wobble: 2 }) }),
        ];
      });
      return { log, result: run({ estimators, sessions, entries }) };
    };
    const p = AI[0] as ProfileId;
    const race = nameOf(13);
    const levelReadsOf = (log: ToyLog): Read[] =>
      callsOf(log, 'toy-mode', 'observe')
        .filter((c) => !c.human && c.sessions.length === 1 && c.sessions[0] === race)
        .flatMap((c) => readsOf(c.read, p, 'toy.level'));
    const { log, result } = world(1100);
    const level = levelReadsOf(log);
    expect(level.length).toBeGreaterThan(0);
    const learned = num(result.values[p]?.['toy.level']);
    const practice = num(result.bySession[nameOf(11)]?.[p]?.['toy.level']);
    const qualifying = num(result.bySession[nameOf(12)]?.[p]?.['toy.level']);
    // the race's own session value of the level (R88): every session observes its levels on its own laps
    const own = result.bySession[race]?.[p]?.['toy.level'];
    expect(own, 'the race observes its own level (R88)').toBeDefined();
    for (const r of level) {
      expect(num(r.value)).not.toBe(practice);
      expect(num(r.value)).not.toBe(qualifying);
      expect(num(r.value), 'race mode never reads the race\'s own level').not.toBe(num(own));
    }
    // the round's push sessions moved the read above the learned value
    expect(level.some((r) => num(r.value) > learned + 10)).toBe(true);
    // roundPush: from the round's push-session observations only, so the race's laps never move it (review 3 N2)
    const slower = levelReadsOf(world(1300).log);
    expect(new Set(slower.map((r) => num(r.value)))).toEqual(new Set(level.map((r) => num(r.value))));
  });
});

describe('runChain: provenance (math §9.2, §9.3; C62a)', () => {
  it('provenance lists every value the estimate used, with fingerprints and hyper', () => {
    const log: ToyLog = [];
    const hyper: LearnHyper = { halfLifeAiDays: 200, halfLifeHumanDays: 60, nu: 5 };
    const estimators = [
      toy({ id: 'toy-u', key: 'toy.u', who: 'track', log }),
      toy({ id: 'toy-d', key: 'toy.d', who: 'driver', log, version: 3, reads: ['toy-u'], minus: (read) => num(read(TRACK, 'toy.u')) }),
    ];
    const entries = [entry('toy.u', 'track', { estimator: 'toy-u' }), entry('toy.d', 'driver', { estimator: 'toy-d' })];
    const sessions = [toySession({ uid: 1, daysOld: 10, gameVersion: '25.1', slots: field() }), toySession({ uid: 2, daysOld: 0, gameVersion: '25.2', slots: field() })];
    const result = run({ estimators, sessions, entries, hyper });
    expect(result.newestSession).toEqual(sessionRef(2));
    expect(result.gameVersion).toBe('25.2');
    const p = AI[0] as ProfileId;
    const v = result.values[p]?.['toy.d'];
    expect(v?.source.kind).toBe('learned');
    if (v?.source.kind !== 'learned') return;
    expect(v.source.hyper).toEqual(hyper);
    expect(v.source.estimatorVersion).toBe(3);
    expect(v.source.gameVersion).toBe('25.2');
    expect(v.source.sessions.map((s) => heldName(s.ref)).sort()).toEqual([nameOf(1), nameOf(2)]);
    for (const s of v.source.sessions) {
      expect(s.stats).toBe(result.statsFingerprints[`toy-d/${heldName(s.ref)}`]);
      expect(s.stats.length).toBeGreaterThan(0);
    }
    // every value the AI-stage estimate read, through prior or read, by its ref with a fingerprint
    const estimate = callsOf(log, 'toy-d', 'estimate').filter((c) => !c.human);
    const used = new Set(estimate.flatMap((c) => [...c.prior, ...c.read]).filter((r) => r.value !== undefined).map((r) => ref(r.profile, r.key)));
    expect(used.has(ref(TRACK, 'toy.u'))).toBe(true);
    expect(used.has(ref(AI_POP, 'toy.d'))).toBe(true);
    for (const r of used) {
      expect(typeof v.source.used[r], r).toBe('string');
      expect((v.source.used[r] as string).length).toBeGreaterThan(0);
    }
  });
});

describe('runChain: no thin-data rules (R63, R64; math §9.5)', () => {
  it('an input that never varied gives its parent ± spread, flagged noData (R63)', () => {
    const at = (x: (j: number) => number) => {
      const e = toy({ id: 'toy-slope', key: 'toy.slope', who: 'track', log: [], slope: true });
      const entries = [entry('toy.slope', 'track', { estimator: 'toy-slope', value: 0.3, spread: 100 })];
      const slots: ToySlot[] = AI.map((ai) => ({ ai, laps: Array.from({ length: 6 }, (_, j) => ({ y: 1000 + 2 * x(j), x: x(j) })) }));
      return run({ estimators: [e], sessions: [toySession({ uid: 1, slots })], entries });
    };
    const flat = at(() => 5);
    const v = flat.values[TRACK]?.['toy.slope'];
    expect(num(v)).toBeCloseTo(0.3, 9);
    expect(v?.total).toBeCloseTo(100, 9);
    expect(v?.source.kind === 'learned' && v.source.noData).toBe(true);
    expect(flat.noData).toContain(ref(TRACK, 'toy.slope'));
    // an input that varied: learned, not flagged
    const varied = at((j) => j);
    const w = varied.values[TRACK]?.['toy.slope'];
    expect(num(w)).toBeCloseTo(2, 1);
    expect(w?.source.kind === 'learned' && w.source.noData === undefined).toBe(true);
    expect(varied.noData).not.toContain(ref(TRACK, 'toy.slope'));
  });

  it('one session with two laps moves a value a little, never skipped (R64)', () => {
    const e = toy({ id: 'toy-track', key: 'toy.track', who: 'track', log: [], sigma: 10 });
    const entries = [entry('toy.track', 'track', { estimator: 'toy-track', value: 0, spread: 5 })];
    const result = run({ estimators: [e], sessions: [toySession({ uid: 1, slots: [{ ai: AI[0] as ProfileId, laps: [200, 200] }] })], entries });
    const v = result.values[TRACK]?.['toy.track'];
    expect(v?.source.kind).toBe('learned');
    expect(v?.source.kind === 'learned' && v.source.noData).toBeFalsy();
    // the precision-weighted mean of the declared 0 ± 5 and two laps at 200 (σ 10)
    expect(num(v)).toBeCloseTo((2 * 200) / 100 / (1 / 25 + 2 / 100), 6);
    expect(num(v)).toBeGreaterThan(0);
    expect(num(v)).toBeLessThan(200);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// E8's shape (R51, R53, R54): step 1's sums weighted by discount (δ_diff, τ_W; AI frames only), step 2's not (T).

type E8Session = { name: string; w: number; n: number; sy: number };
type E8Stat = readonly E8Session[];

const E8_ENTRIES: readonly EntryDeclaration[] = [
  entry('toy.deltaDiff', 'driver', { estimator: 'toy-e8', holder: AI_POP, frames: 'ai' }),
  entry('toy.tauW', 'track', { estimator: 'toy-e8', holder: 'track:population' }),
  entry('toy.T', 'track', { estimator: 'toy-e8' }),
];

/** Every AI-population lap of the slice the role frames give (the toy's way), as n and Σy. */
function e8Toy(): Estimator<E8Stat> {
  const inRanges = (f: number, ranges: readonly { from: number; to?: number }[]) => ranges.some((r) => f >= r.from && (r.to === undefined || f < r.to));
  return {
    id: 'toy-e8',
    unit: 'toy',
    entries: ['toy.deltaDiff', 'toy.tauW', 'toy.T'],
    blockBecause: 'the toy of E8\'s block',
    isolatedBy: 'the toy\'s laps',
    reads: [],
    kind: 'quick',
    version: 1,
    parents: { 'toy.deltaDiff': {}, 'toy.tauW': {}, 'toy.T': {} },
    measure: (slice) => {
      let n = 0;
      let sy = 0;
      for (const l of slice.projection.laps) {
        const frames = slice.roleFrames.find((r) => (r.car as number) === (l.carId as number));
        if (frames === undefined || !(inRanges(l.frame as number, frames.ai) || inRanges(l.frame as number, frames.human))) continue;
        n += 1;
        sy += l.lapTimeMs as number;
      }
      return [{ name: heldName(slice.ref), w: 1, n, sy }];
    },
    empty: [],
    combine: (a, b) => [...a, ...b],
    subtract: (a, b) => a.slice(0, a.length - b.length),
    discount: (s, factor) => s.map((x) => ({ ...x, w: x.w * factor })),
    estimate: (s) => {
      const weighted = s.reduce((acc, x) => ({ n: acc.n + x.w * x.n, sy: acc.sy + x.w * x.sy }), { n: 0, sy: 0 });
      const plain = s.reduce((acc, x) => ({ n: acc.n + x.n, sy: acc.sy + x.sy }), { n: 0, sy: 0 });
      if (!(weighted.n > 0)) return {};
      const step1 = weighted.sy / weighted.n;
      return {
        [AI_POP]: { 'toy.deltaDiff': pv(step1, 1) },
        'track:population': { 'toy.tauW': pv(step1, 1) },
        [TRACK]: { 'toy.T': pv(plain.sy / plain.n, 1) },
      };
    },
    fromValue: () => [],
    observe: () => ({ values: {}, blocks: [] }),
  };
}
