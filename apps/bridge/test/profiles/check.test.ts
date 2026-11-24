// The held-out check harness (race model Plan 1 Task M11; design §13; C62a, C84, C86): synthetic slices and the toy
// normal-mean estimator of M1 (`toyDriver`), no stored session and no data dir. Leaving one session (or round) out
// equals refitting without it; the 80 % coverage of well-specified data is about 0.8; two feeds of one session count
// once; `--from-neutral` starts every declared value at its neutral start and the report sets each learned value
// beside its entry's expected value; a session of an open round is never learned from but may be predicted.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carId, known, LEARN_HYPER_DEFAULTS, unknown, type BasisSidecar, type EntryKey, type Known, type ProfileId, type ProfileValue, type SessionBasis, type SessionKind, type SessionRef } from '@pitwall/domain';
import type { Neutral } from '@pitwall/analysis';
import { createRng, type DeepReadonly, type EstimatorCtx, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normal, toyDriver, toySlice, type NormalStat, type ToyCar } from '../../../../packages/engine/test/support/toy-estimators.ts';
import { pv } from '../../../../packages/engine/test/support/profile-values.ts';
import { findEstimator, parseCheckArgs } from '../../src/cli/commands/profiles.ts';
import { heldName, heldOut, startValues, Z80, type HeldOutResult, type HeldOutSession } from '../../src/profiles/check/held-out.ts';
import { checkReport, reportText } from '../../src/profiles/check/report.ts';
import { associationOf, checkSessions, readCheckSessions, type CheckRepository, type StoredCheckRow } from '../../src/profiles/check/stored-slices.ts';
import type { ResolvedValue } from '../../src/profiles/resolve.ts';
import { UsageError } from '../../src/cli/usage.ts';
import { basisSidecarPath } from '../../src/pipeline/basis-sidecar.ts';
import { decisionsSidecarPath, type RecordedDecision } from '../../src/pipeline/decision-sidecars.ts';
import type { SessionKey, StoredSessionRow } from '../../src/storage/db.ts';
import { car, history, session as sessionRow, stored } from '../storage/records.ts';

// --- the toy estimator and its values -------------------------------------------------------------------------------

const KEY: EntryKey = 'toy.pace';
/** The between spread of the toy's pace, held by the AI driver population and driver defaults (R61). */
const TAU: EntryKey = `${KEY}.tauBetween`;
const AI_POP: ProfileId = 'driver:ai-population';
const AI: readonly ProfileId[] = ['driver:ai:1', 'driver:ai:2', 'driver:ai:3'];

/** The AI drivers' pace shrinks toward the AI driver population's value, persons' toward driver defaults' (M1's toy). */
const PARENTS = { aiDriver: { profile: AI_POP, key: KEY }, person: { profile: 'driver:defaults', key: KEY } } as const;
const estimator = (sigma = 0.3) => toyDriver(KEY, PARENTS, { sigma });

/** The values the toy reads: the AI population's pace 3.0 ± 0.2 and a wide between spread τ (the shrinkage is then small). */
const valuesWith = (tau: number, parent = 3.0): ProfileValues => ({
  [AI_POP]: { [KEY]: pv(parent, 0.2), [TAU]: pv(tau, 0) },
  'driver:defaults': { [KEY]: pv(2.5, 0.3), [TAU]: pv(0.4, 0) },
});
const readOf = (values: ProfileValues): ReadValue => (p, k) => values[p]?.[k];
const READ = readOf(valuesWith(2));
const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

const num = (v: Known<number>): number => {
  if (!v.known) throw new Error(`expected a known number, got unknown(${v.reason})`);
  return v.value;
};

// --- synthetic sessions ---------------------------------------------------------------------------------------------

const ref = (i: number, weekend = 'w1'): SessionRef => ({ sessionUid: String(1000 + i), weekendId: weekend });

/** A toy session `i` of `round`: each AI driver's samples as its laps (M1's `toySlice`), named by session uid + weekend id. */
function session(i: number, cars: readonly ToyCar[], o: { round?: string; open?: boolean; feedCar?: number } = {}): HeldOutSession {
  const r = ref(i, o.round ?? 'w1');
  const slice = toySlice(cars, i);
  return { ref: r, slice: { ...slice, ref: r, feedCar: carId(o.feedCar ?? 0) } as DeepReadonly<SessionSlice>, round: o.round ?? 'w1', open: o.open ?? false };
}

/** Fixed samples: each AI driver `d` (index) at 2.5 + 0.4·d, with a session-dependent wobble. */
const fixedCars = (i: number, laps = 3): ToyCar[] =>
  AI.map((p, d) => ({ ai: p, samples: Array.from({ length: laps }, (_, n) => 2.5 + 0.4 * d + 0.05 * Math.sin(7 * i + 3 * n + d)) }));

/** The estimate of `slices` folded from empty (a refit from scratch). */
function refit(slices: readonly HeldOutSession[], read: ReadValue = READ): ProfileValues {
  const e = estimator();
  const s = slices.reduce<NormalStat>((acc, x) => e.combine(acc, e.measure(x.slice, CTX)), e.empty);
  return e.estimate(s, read, read, CTX);
}

/** The session's own estimate from its own statistic alone. */
const own = (x: HeldOutSession, read: ReadValue = READ): ProfileValues => estimator().estimate(estimator().measure(x.slice, CTX), read, read, CTX);

const rowsOf = (result: HeldOutResult, held: string) => result.perHeldOut.filter((r) => r.held === held);

describe('heldOut: leaving one out equals refitting without it', () => {
  const sessions = [0, 1, 2, 3].map((i) => session(i, fixedCars(i)));

  it('leave-one-session-out equals refitting without that session', () => {
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    for (const h of sessions) {
      const rows = rowsOf(result, heldName(h.ref));
      expect(rows.map((r) => r.profile).sort()).toEqual([...AI].sort());
      const predicted = refit(sessions.filter((x) => x !== h));
      const measured = own(h);
      for (const row of rows) {
        expect(row.key).toBe(KEY);
        const want = predicted[row.profile]![KEY]!;
        expect(num(row.predicted.value)).toBeCloseTo(num(want.value), 9);
        expect(row.predicted.total).toBeCloseTo(want.total, 9);
        const m = measured[row.profile]![KEY]!;
        expect(num(row.measured)).toBeCloseTo(num(m.value), 9);
        expect(num(row.z)).toBeCloseTo((num(m.value) - num(want.value)) / Math.sqrt(want.total ** 2 + m.total ** 2), 9);
      }
    }
    expect(result.n).toBe(sessions.length * AI.length);
    const z = result.perHeldOut.map((r) => num(r.z));
    expect(num(result.coverage80)).toBeCloseTo(z.filter((x) => Math.abs(x) <= Z80).length / z.length, 12);
    const abs = result.perHeldOut.map((r) => Math.abs(num(r.measured) - num(r.predicted.value)));
    expect(num(result.meanAbs)).toBeCloseTo(abs.reduce((a, b) => a + b, 0) / abs.length, 12);
  });

  it('the fitted values are the estimate over every training session', () => {
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    const all = refit(sessions);
    for (const p of AI) expect(num(result.fitted[p]![KEY]!.value)).toBeCloseTo(num(all[p]![KEY]!.value), 9);
  });

  it('leave-one-round-out equals refitting without every session of that round', () => {
    const byRound = [session(0, fixedCars(0), { round: 'r1' }), session(1, fixedCars(1), { round: 'r1' }), session(2, fixedCars(2), { round: 'r2' }), session(3, fixedCars(3), { round: 'r2' })];
    const result = heldOut(estimator(), byRound, 'round', READ, CTX);
    for (const round of ['r1', 'r2']) {
      const rows = rowsOf(result, round);
      const members = byRound.filter((x) => x.round === round);
      expect(rows).toHaveLength(members.length * AI.length);
      const predicted = refit(byRound.filter((x) => x.round !== round));
      for (const row of rows) expect(num(row.predicted.value)).toBeCloseTo(num(predicted[row.profile]![KEY]!.value), 9);
    }
  });
});

describe('heldOut: coverage80', () => {
  /** 60 simulated fields: each AI driver's true pace drawn about the parent with τ, 5 sessions of 4 laps with noise σ_data. */
  function simulatedCoverage(sigmaModel: number): number {
    const tau = 2;
    const rng = createRng(11);
    const draws = Array.from({ length: 60 }, () => {
      const truth = AI.map(() => 3.0 + tau * normal(rng));
      const sessions = [0, 1, 2, 3, 4].map((i) => session(i, AI.map((p, d) => ({ ai: p, samples: Array.from({ length: 4 }, () => truth[d]! + 0.3 * normal(rng)) }))));
      return heldOut(estimator(sigmaModel), sessions, 'session', readOf(valuesWith(tau)), CTX);
    });
    const n = draws.reduce((a, d) => a + d.n, 0);
    return draws.reduce((a, d) => a + num(d.coverage80) * d.n, 0) / n;
  }

  it('coverage80 of well-specified simulated data is 0.8 ± 0.1', () => {
    const coverage = simulatedCoverage(0.3);
    expect(coverage).toBeGreaterThanOrEqual(0.7);
    expect(coverage).toBeLessThanOrEqual(0.9);
  });

  it('an estimator whose spreads are too narrow (σ 0.1 on data of σ 0.3) covers well under 0.8', () => {
    expect(simulatedCoverage(0.1)).toBeLessThan(0.6);
  });
});

describe('heldOut: one session, one count', () => {
  it('two feeds count once', () => {
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i)));
    const twice = [...sessions, session(1, fixedCars(1), { feedCar: 5 })];
    const once = heldOut(estimator(), sessions, 'session', READ, CTX);
    const both = heldOut(estimator(), twice, 'session', READ, CTX);
    expect(both.n).toBe(once.n);
    expect(both.perHeldOut).toEqual(once.perHeldOut);
    expect(both.fitted).toEqual(once.fitted);
  });

  it('checkSessions reads each session from one feed: the one with the most laps', () => {
    const basis: SessionBasis = { practice: [], qualifying: null };
    const rows: StoredCheckRow[] = [
      { ref: ref(1), playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis },
      { ref: ref(1), playerCar: carId(3), laps: 24, kind: 'practice', trackId: 26, complete: true, basis },
      { ref: ref(2), playerCar: carId(0), laps: 10, kind: 'practice', trackId: 26, complete: true, basis },
    ];
    const plans = checkSessions(rows);
    expect(plans).toHaveLength(2);
    expect(plans.find((p) => p.ref.sessionUid === ref(1).sessionUid)?.feedCar).toBe(carId(3));
    expect(plans.find((p) => p.ref.sessionUid === ref(2).sessionUid)?.feedCar).toBe(carId(0));
  });
});

describe('heldOut: open rounds', () => {
  const closed = [session(0, fixedCars(0), { round: 'r1' }), session(1, fixedCars(1), { round: 'r1' }), session(2, fixedCars(2), { round: 'r1' })];
  const open = session(3, fixedCars(3, 6).map((c) => ({ ...c, samples: c.samples.map((x) => x + 1) })), { round: 'r2', open: true });

  it('a session of an open round is left out of the training sets (never learned from, C62a) but may be predicted', () => {
    const result = heldOut(estimator(), [...closed, open], 'session', READ, CTX);
    // never learned from: the fitted values and every other session's prediction leave it out
    const fitted = refit(closed);
    for (const p of AI) expect(num(result.fitted[p]![KEY]!.value)).toBeCloseTo(num(fitted[p]![KEY]!.value), 9);
    for (const h of closed) {
      const predicted = refit(closed.filter((x) => x !== h));
      for (const row of rowsOf(result, heldName(h.ref))) expect(num(row.predicted.value)).toBeCloseTo(num(predicted[row.profile]![KEY]!.value), 9);
    }
    // predicted: from every training session
    const rows = rowsOf(result, heldName(open.ref));
    expect(rows.map((r) => r.profile).sort()).toEqual([...AI].sort());
    for (const row of rows) expect(num(row.predicted.value)).toBeCloseTo(num(fitted[row.profile]![KEY]!.value), 9);
  });

  it('leaving its round out predicts it from every closed round', () => {
    const result = heldOut(estimator(), [...closed, open], 'round', READ, CTX);
    const fitted = refit(closed);
    const rows = rowsOf(result, 'r2');
    expect(rows).toHaveLength(AI.length);
    for (const row of rows) expect(num(row.predicted.value)).toBeCloseTo(num(fitted[row.profile]![KEY]!.value), 9);
  });

  it('checkSessions: a round whose race is not stored complete is open; the incomplete race itself is not read', () => {
    const practice = ref(10, 'w2');
    const qualifying = ref(11, 'w2');
    const race = ref(12, 'w2');
    const otherPractice = ref(20, 'w3');
    const otherRace = ref(21, 'w3');
    const none: SessionBasis = { practice: [], qualifying: null };
    const rows: StoredCheckRow[] = [
      { ref: practice, playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis: none },
      { ref: qualifying, playerCar: carId(0), laps: 8, kind: 'qualifying', trackId: 26, complete: true, basis: { practice: [practice], qualifying: null } },
      { ref: race, playerCar: carId(0), laps: 4, kind: 'race', trackId: 26, complete: false, basis: { practice: [], qualifying } },
      { ref: otherPractice, playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis: none },
      { ref: otherRace, playerCar: carId(0), laps: 50, kind: 'race', trackId: 26, complete: true, basis: { practice: [otherPractice], qualifying: null } },
    ];
    const plans = checkSessions(rows);
    const of = (r: SessionRef) => plans.find((p) => p.ref.sessionUid === r.sessionUid && p.ref.weekendId === r.weekendId);
    expect(of(race)).toBeUndefined();
    expect(of(practice)?.open).toBe(true);
    expect(of(qualifying)?.open).toBe(true);
    expect(of(practice)?.round).toBe(of(qualifying)?.round);
    expect(of(otherPractice)?.open).toBe(false);
    expect(of(otherRace)?.open).toBe(false);
    expect(of(otherRace)?.round).toBe(of(otherPractice)?.round);
    expect(of(otherRace)?.round).not.toBe(of(practice)?.round);
  });

  it('checkSessions --track keeps the sessions on that track only', () => {
    const none: SessionBasis = { practice: [], qualifying: null };
    const rows: StoredCheckRow[] = [
      { ref: ref(1), playerCar: carId(0), laps: 20, kind: 'practice', trackId: 26, complete: true, basis: none },
      { ref: ref(2, 'w9'), playerCar: carId(0), laps: 20, kind: 'practice', trackId: 10, complete: true, basis: none },
    ];
    expect(checkSessions(rows, { track: 10 }).map((p) => p.ref)).toEqual([ref(2, 'w9')]);
  });
});

describe('readCheckSessions: rounds from every stored row and its sidecars (C62, C62a)', () => {
  // The rows of a fake weekend repository, each with its recording in a temp dir the test made (C84); a sidecar is
  // written only where a test names one. An incomplete row's log is never read and a row not served is never read past
  // its `projectionOf` (C28, C61): the fake throws on either, so only the rows and the sidecars give their bases.
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pitwall-check-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const keyText = (k: SessionKey): string => `${k.sessionUid}/${k.weekendId}/${k.playerCar}`;
  const refOf = (row: StoredSessionRow): SessionRef => ({ sessionUid: row.sessionUid, weekendId: row.weekendId });
  const NO_BASIS: SessionBasis = { practice: [], qualifying: null };

  /** A stored row of feed car 1: session `uid` of `weekendId`, its recording in the temp dir. */
  const row = (uid: string, weekendId: string, kind: SessionKind, complete: boolean, startBasis: SessionBasis | null = null): StoredSessionRow =>
    stored(sessionRow(uid, { weekendId, kind, playerCar: car(1), pwrecPath: join(dir, `${uid}.pwrec`) }), complete, 'unversioned', startBasis);

  /** A weekend repository over `rows`; the rows `unserved` names are complete but not served (stale, their recording missing). */
  function fakeRepo(rows: readonly StoredSessionRow[], unserved: readonly StoredSessionRow[] = []): CheckRepository {
    const byKey = new Map(rows.map((r) => [keyText(r), r]));
    const notServed = new Set(unserved.map(keyText));
    const readable = (k: SessionKey): StoredSessionRow => {
      const r = byKey.get(keyText(k));
      if (r === undefined) throw new Error(`no stored row ${keyText(k)}`);
      if (!r.complete) throw new Error(`the log of an incomplete row was read: ${keyText(k)}`);
      return r;
    };
    return {
      sessionsOf: (weekendId) => rows.filter((r) => r.weekendId === weekendId),
      sessionOf: (k) => byKey.get(keyText(k)),
      projectionOf: async (k) => {
        readable(k);
        return notServed.has(keyText(k)) ? undefined : (history() as Awaited<ReturnType<CheckRepository['projectionOf']>>);
      },
      finalBasisInputs: (k) => {
        const r = readable(k);
        if (notServed.has(keyText(k))) throw new Error(`the stale log of a row not served was read: ${keyText(k)}`);
        return { startBasis: r.startBasis, decisions: [] };
      },
      seatSessionsBefore: () => [],
    };
  }

  const writeBasisSidecar = (r: StoredSessionRow, start: SessionBasis): void =>
    writeFileSync(basisSidecarPath(r.pwrecPath as string), JSON.stringify({ start, preselected: start } satisfies BasisSidecar));
  const writeDecisionsSidecar = (r: StoredSessionRow, bases: readonly SessionBasis[]): void =>
    writeFileSync(
      decisionsSidecarPath(r.pwrecPath as string),
      JSON.stringify(bases.map((basis, i): RecordedDecision => ({ recordIndex: 100 * (i + 1), decision: { kind: 'basisChosen', basis } }))),
    );

  async function read(rows: readonly StoredSessionRow[], unserved: readonly StoredSessionRow[] = []) {
    const warnings: string[] = [];
    const sessions = await readCheckSessions({
      repo: fakeRepo(rows, unserved),
      weekendIds: [...new Set(rows.map((r) => r.weekendId))].sort(),
      track: () => unknown('notApplicable'),
      warn: (text) => warnings.push(text),
    });
    const of = (r: StoredSessionRow): HeldOutSession | undefined => sessions.find((s) => heldName(s.ref) === heldName(refOf(r)));
    return { sessions, of, warnings };
  }

  it('an incomplete race whose basis sidecar names a practice keeps that practice\'s round open (never in the training set)', async () => {
    // a practice of another weekend, named only by the running race's basis sidecar (its row's start basis NULL: migrated)
    const practice = row('11', 'w1', 'practice', true);
    const race = row('21', 'w2', 'race', false);
    writeBasisSidecar(race, { practice: [refOf(practice)], qualifying: null });
    const alone = row('31', 'w3', 'practice', true);

    const { sessions, of } = await read([practice, race, alone]);
    expect(of(race)).toBeUndefined();
    expect(of(practice)?.open).toBe(true);
    expect(of(alone)?.open).toBe(false);
    expect(sessions).toHaveLength(2);
  });

  it('an incomplete race\'s basisChosen decision in its decisions sidecar counts for its round', async () => {
    // the race started on its own weekend's practice; two basis-chosen decisions later named a qualifying, then another
    // weekend's practice and qualifying (whose own basis names a third practice): every session any of them names is in
    // its open round (a decision a flashback voided too: it errs toward open)
    const ownPractice = row('11', 'w2', 'practice', true);
    const ownQualifying = row('12', 'w2', 'qualifying', true);
    const otherPractice = row('41', 'w4', 'practice', true);
    const otherPractice2 = row('42', 'w4', 'practice', true);
    const otherQualifying = row('43', 'w4', 'qualifying', true, { practice: [refOf(otherPractice2)], qualifying: null });
    const race = row('21', 'w2', 'race', false, { practice: [refOf(ownPractice)], qualifying: null });
    writeDecisionsSidecar(race, [
      { practice: [], qualifying: refOf(ownQualifying) },
      { practice: [refOf(otherPractice)], qualifying: refOf(otherQualifying) },
    ]);
    const alone = row('31', 'w3', 'practice', true);

    const { of } = await read([ownPractice, ownQualifying, race, alone, otherPractice, otherPractice2, otherQualifying]);
    const members = [ownPractice, ownQualifying, otherPractice, otherPractice2, otherQualifying];
    for (const m of members) expect(of(m)?.open, `${m.sessionUid} open`).toBe(true);
    expect(new Set(members.map((m) => of(m)?.round)).size).toBe(1);
    expect(of(race)).toBeUndefined();
    expect(of(alone)?.open).toBe(false);
    expect(of(alone)?.round).not.toBe(of(ownPractice)?.round);
  });

  it('a complete but unserved row still joins its round, out of the slices', async () => {
    // the running race names a qualifying that is stale with its recording missing; that qualifying's row names its practice
    const practice = row('11', 'w2', 'practice', true);
    const qualifying = row('12', 'w2', 'qualifying', true, { practice: [refOf(practice)], qualifying: null });
    const race = row('21', 'w2', 'race', false, { ...NO_BASIS, qualifying: refOf(qualifying) });
    const alone = row('31', 'w3', 'practice', true);

    const { sessions, of, warnings } = await read([practice, qualifying, race, alone], [qualifying]);
    expect(of(qualifying)).toBeUndefined();
    expect(warnings.some((w) => w.includes(qualifying.sessionUid))).toBe(true);
    expect(of(practice)?.open).toBe(true);
    expect(of(alone)?.open).toBe(false);
    expect(sessions).toHaveLength(2);
  });
});

describe('--from-neutral and the report', () => {
  const resolvedValue = (value: number, total: number, resolvedFrom: ResolvedValue['resolvedFrom']): ResolvedValue => ({ ...pv(value, total), resolvedFrom });
  /** The store's resolved values: the AI population's pace declared at 50 ± 1, its τ declared at 0.5; a rating as the ratings file states it. */
  const RESOLVED: Record<ProfileId, Record<EntryKey, ResolvedValue>> = {
    [AI_POP]: { [KEY]: resolvedValue(50, 1, 'declared'), [TAU]: resolvedValue(0.5, 0, 'declared') },
    'driver:defaults': { [KEY]: resolvedValue(40, 1, 'declared'), [TAU]: resolvedValue(0.4, 0, 'declared') },
    'driver:ai:1': { 'ratings.pace': resolvedValue(85, 0, 'declared') },
  };
  const NEUTRAL: Record<EntryKey, Neutral> = {
    [KEY]: { value: 0, spread: 2.5, note: 'offsets 0' },
    [TAU]: { value: 1, spread: 1, note: 'a wide prior' },
    'ratings.pace': { gameStated: true, note: 'the game states it' },
  };
  const neutralOf = (key: EntryKey): Neutral | undefined => NEUTRAL[key];
  const EXPECTED = { value: 2.9, spread: 0.2, source: 'toy research' };
  const expectedOf = (key: EntryKey) => (key === KEY ? EXPECTED : undefined);

  it('--from-neutral starts every value at its neutral default; a game-stated value stays as the game states it', () => {
    const read = startValues(RESOLVED, { fromNeutral: true, neutralOf });
    const pace = read(AI_POP, KEY)!;
    expect(pace.value).toEqual(known(0, 0));
    expect(pace.total).toBe(2.5);
    expect(read(AI_POP, TAU)!.value).toEqual(known(1, 0));
    expect(read('driver:defaults', KEY)!.value).toEqual(known(0, 0));
    expect(read('driver:ai:1', 'ratings.pace')!.value).toEqual(known(85, 0));
    expect(read('driver:ai:9', KEY)).toBeUndefined();
  });

  it('without --from-neutral the check starts from the store\'s resolved values', () => {
    const read = startValues(RESOLVED, { fromNeutral: false, neutralOf });
    expect(read(AI_POP, KEY)!.value).toEqual(known(50, 0));
    expect(read(AI_POP, TAU)!.value).toEqual(known(0.5, 0));
  });

  it('--from-neutral learns from the neutral start, and the report compares each learned value with its entry\'s expected value', () => {
    // one lap per session: the start still shows in the learned values
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i, 1)));
    const fromNeutral = heldOut(estimator(), sessions, 'session', startValues(RESOLVED, { fromNeutral: true, neutralOf }), CTX);
    const fromDeclared = heldOut(estimator(), sessions, 'session', startValues(RESOLVED, { fromNeutral: false, neutralOf }), CTX);
    for (const p of AI) expect(num(fromNeutral.fitted[p]![KEY]!.value)).toBeLessThan(num(fromDeclared.fitted[p]![KEY]!.value));

    const report = checkReport(fromNeutral, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: true, expectedOf });
    expect(report.fromNeutral).toBe(true);
    expect(report.estimator).toBe('toy.toy.pace');
    expect(report.n).toBe(fromNeutral.n);
    expect(report.meanAbs).toEqual(fromNeutral.meanAbs);
    expect(report.coverage80).toEqual(fromNeutral.coverage80);
    expect(report.values.map((v) => v.profile).sort()).toEqual([...AI].sort());
    for (const v of report.values) {
      const learned: ProfileValue = fromNeutral.fitted[v.profile]![v.key]!;
      expect(v.key).toBe(KEY);
      expect(v.learned).toEqual(learned.value);
      expect(v.total).toBe(learned.total);
      expect(v.expected).toEqual(EXPECTED);
      expect(num(v.diff)).toBeCloseTo(num(learned.value) - EXPECTED.value, 12);
    }
    expect(report.against).toBeNull();
    const text = reportText(report);
    expect(text).toContain('toy.toy.pace');
    expect(text).toContain(KEY);
  });

  it('an entry without an expected value is reported with none and an unknown difference', () => {
    const sessions = [0, 1].map((i) => session(i, fixedCars(i)));
    const report = checkReport(heldOut(estimator(), sessions, 'session', READ, CTX), { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf: () => undefined });
    for (const v of report.values) {
      expect(v.expected).toBeNull();
      expect(v.diff.known).toBe(false);
    }
  });

  it('--against puts today\'s numbers beside the check\'s', () => {
    const sessions = [0, 1, 2].map((i) => session(i, fixedCars(i)));
    const result = heldOut(estimator(), sessions, 'session', READ, CTX);
    const report = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf, against: { meanAbs: 0.5, coverage80: 0.6 } });
    expect(report.against).toEqual({ meanAbs: { today: 0.5, now: result.meanAbs }, coverage80: { today: 0.6, now: result.coverage80 } });
    const partial = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf, against: { meanAbs: 0.5 } });
    expect(partial.against).toEqual({ meanAbs: { today: 0.5, now: result.meanAbs } });
  });

  it('n = 0 gives meanAbs and coverage80 unknown(\'insufficientData\'), and --json writes them as unknown', () => {
    // no held-out value: missing data is unknown(reason), never NaN or null (C3), as `pitwall score` reports it
    const result = heldOut(estimator(), [], 'session', READ, CTX);
    expect(result.n).toBe(0);
    expect(result.meanAbs).toEqual(unknown('insufficientData'));
    expect(result.coverage80).toEqual(unknown('insufficientData'));

    const report = checkReport(result, { estimator: 'toy.toy.pace', leave: 'session', fromNeutral: false, expectedOf, against: { meanAbs: 0.5, coverage80: 0.6 } });
    expect(report.meanAbs).toEqual(unknown('insufficientData'));
    expect(report.coverage80).toEqual(unknown('insufficientData'));
    expect(report.against).toEqual({ meanAbs: { today: 0.5, now: unknown('insufficientData') }, coverage80: { today: 0.6, now: unknown('insufficientData') } });

    // --json writes the report as JSON.stringify does (`pitwall profiles check`): each unknown with its reason
    const json = JSON.parse(JSON.stringify(report, null, 2)) as Record<string, unknown> & { against: { meanAbs: { now: unknown }; coverage80: { now: unknown } } };
    const missing = { known: false, reason: 'insufficientData' };
    expect(json['meanAbs']).toEqual(missing);
    expect(json['coverage80']).toEqual(missing);
    expect(json.against.meanAbs.now).toEqual(missing);
    expect(json.against.coverage80.now).toEqual(missing);

    expect(reportText(report)).toContain('meanAbs unknown (insufficientData)');
  });
});

describe('the association until M6', () => {
  it('AI frames name driver:ai:<driverId>, human frames are unassigned; each slot its team, each compound its tyre', () => {
    const association = associationOf({ trackId: 26, cars: [{ teamId: 0, driverId: 9 }, { teamId: 104, driverId: null }], compounds: [16, 18, 7] });
    expect(association).toEqual({
      track: 'track:26',
      car: ['car:0', 'car:104'],
      tyre: { 16: 'tyre:16', 18: 'tyre:18', 7: 'tyre:7' },
      aiDriver: ['driver:ai:9', null],
      humanDriver: [null, null],
    });
  });
});

describe('pitwall profiles check: its arguments', () => {
  it('reads the estimator id and every flag; --leave defaults to session', () => {
    expect(parseCheckArgs(['check', 'pit-stop.stop'], {})).toEqual({ estimator: 'pit-stop.stop', leave: 'session', fromNeutral: false });
    expect(parseCheckArgs(['check', 'fuel.base'], { leave: 'round', track: '26', 'from-neutral': true, json: 'out.json', against: 'today.json' })).toEqual({
      estimator: 'fuel.base',
      leave: 'round',
      track: 26,
      fromNeutral: true,
      json: 'out.json',
      against: 'today.json',
    });
  });

  it('a missing estimator, another verb, a bad --leave or --track is a usage error', () => {
    expect(() => parseCheckArgs(['check'], {})).toThrow(UsageError);
    expect(() => parseCheckArgs(['learn', 'fuel.base'], {})).toThrow(UsageError);
    expect(() => parseCheckArgs([], {})).toThrow(UsageError);
    expect(() => parseCheckArgs(['check', 'fuel.base', 'extra'], {})).toThrow(UsageError);
    expect(() => parseCheckArgs(['check', 'fuel.base'], { leave: 'lap' })).toThrow(UsageError);
    expect(() => parseCheckArgs(['check', 'fuel.base'], { track: 'zandvoort' })).toThrow(UsageError);
  });

  it('an unknown estimator id is a usage error naming the registered ones', () => {
    const e = estimator();
    expect(findEstimator(e.id, [e])).toBe(e);
    expect(() => findEstimator('nope', [e])).toThrow(UsageError);
    expect(() => findEstimator('nope', [e])).toThrow(e.id);
  });
});
