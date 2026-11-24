// The scheduler's `basis` and `profiles` triggers and `run({ force })` (race model Plan 2 M8; review B1, O1, P1; C31,
// C48, C62, C62a, C76): a round calculator (`round:<id>`, cadence `{ onChange: ['basis', 'profiles'] }`, reads
// 'decisions') reruns only when the basis or the run snapshot in force (its fingerprint or association) changed, never on
// a lap or a plan decision; the planning pass runs a given set of calculators whatever their cadence and need.
import { describe, expect, it } from 'vitest';
import { carId, type DecisionRecord } from '@pitwall/domain';
import type { BasisContext, SchedulerInput } from '../../src/index.ts';
import { A, B } from '../support/basis.ts';
import { runSnapshots } from '../support/profile-values.ts';
import { delta, input, quick, sched } from '../support/scheduler.ts';

/** A round calculator as M8 declares it: reads the decisions, runs on the basis and the profiles triggers. */
const round = (id = 'round:toy') => quick(id, { reads: ['decisions'], cadence: { onChange: ['basis', 'profiles'] } });

/** The input at `t` with these decisions in the projection, this basis and these run snapshots. */
const at = (
  t: number,
  o: { changed?: Parameters<typeof input>[1]; decisions?: DecisionRecord[]; basis?: BasisContext; profiles?: SchedulerInput['profiles']; d?: SchedulerInput['delta'] } = {},
): SchedulerInput => {
  const base = input(t, o.changed ?? ['timing'], o.d ?? delta());
  return { ...base, history: { ...base.history, decisions: o.decisions ?? [] } as never, basis: o.basis, profiles: o.profiles ?? null };
};

const SNAPS = runSnapshots('A');
const planCommitted = { kind: 'planCleared', carId: carId(0), frame: 5 } as DecisionRecord;
const snapshotChosen: DecisionRecord = { kind: 'snapshotChosen', snapshot: 'B', frame: 6 };
const association: DecisionRecord = { kind: 'association', role: { kind: 'aiDriver', car: carId(1) }, profile: 'driver:ai:77', frame: 7 };
const basisChosen: DecisionRecord = { kind: 'basisChosen', basis: B.basis, frame: 8 };

describe('the round calculator\'s triggers (M8; review B1)', () => {
  it('does not run on a lap or on a plan decision', () => {
    const s = sched([round()]);
    expect(s.run(at(0, { basis: A, profiles: SNAPS })).ran).toEqual(['round:toy']);
    expect(s.run(at(1, { changed: ['laps'], d: delta(0, 1), basis: A, profiles: SNAPS })).ran).toEqual([]);
    expect(s.run(at(2, { changed: ['decisions'], decisions: [planCommitted], basis: A, profiles: SNAPS })).ran).toEqual([]);
  });

  it('runs when the start snapshot enters at startAt (no decision, no change tag of its own)', () => {
    const s = sched([round()]);
    expect(s.run(at(0, { basis: A })).ran).toEqual(['round:toy']);
    expect(s.run(at(1, { basis: A })).ran).toEqual([]);
    // the snapshot sidecar's start enters: `view.profiles` turns from notApplicable to snapshot A
    expect(s.run(at(2, { basis: A, profiles: SNAPS })).ran).toEqual(['round:toy']);
    expect(s.run(at(3, { basis: A, profiles: SNAPS })).ran).toEqual([]);
  });

  it('runs on a snapshotChosen and on an association decision', () => {
    const s = sched([round()]);
    s.run(at(0, { basis: A, profiles: SNAPS }));
    expect(s.run(at(1, { changed: ['decisions'], decisions: [snapshotChosen], basis: A, profiles: SNAPS })).ran).toEqual(['round:toy']);
    expect(s.run(at(2, { changed: ['decisions'], decisions: [snapshotChosen, association], basis: A, profiles: SNAPS })).ran).toEqual(['round:toy']);
    expect(s.run(at(3, { changed: ['decisions'], decisions: [snapshotChosen, association, planCommitted], basis: A, profiles: SNAPS })).ran).toEqual([]);
  });

  it('runs when the basis changes (basisChosen), once', () => {
    const s = sched([round()]);
    s.run(at(0, { basis: A, profiles: SNAPS }));
    expect(s.run(at(1, { changed: ['decisions'], decisions: [basisChosen], basis: B, profiles: SNAPS })).ran).toEqual(['round:toy']);
    expect(s.run(at(2, { decisions: [basisChosen], basis: B, profiles: SNAPS })).ran).toEqual([]);
  });

  it('counts the triggers as affecting a unit whatever it reads (isAffected)', () => {
    const s = sched([quick('round:laps', { reads: ['laps'], cadence: { onChange: ['basis', 'profiles'] } })]);
    s.run(at(0, { basis: A }));
    expect(s.run(at(1, { basis: B })).ran).toEqual(['round:laps']);
    expect(s.run(at(2, { basis: B, profiles: SNAPS })).ran).toEqual(['round:laps']);
  });
});

describe('Scheduler.run({ force }) (R78\'s planning pass; review O1, P1)', () => {
  it('runs exactly the given set in dependency order, round:* included, ignoring cadence and need', () => {
    const s = sched(
      [
        round('round:a'),
        quick('refined:a', { reads: [{ calculator: 'round:a' }, 'decisions'], cadence: { onChange: ['laps', 'profiles'] } }),
        quick('other', { reads: ['timing'] }),
        quick('lapper', { reads: ['laps'], cadence: 'lapCompleted' }),
      ],
      ['other'],
    );
    s.run(at(0, { basis: A, profiles: SNAPS }));
    const r = s.run(at(0, { basis: A, profiles: SNAPS }), { force: new Set(['refined:a', 'round:a', 'lapper']) });
    expect(r.ran).toEqual(['round:a', 'refined:a', 'lapper']);
  });

  it('runs a forced calculator again on an unchanged input', () => {
    const s = sched([round('round:a')]);
    expect(s.run(at(0, { basis: A, profiles: SNAPS })).ran).toEqual(['round:a']);
    expect(s.run(at(0, { basis: A, profiles: SNAPS }), { force: ['round:a'] }).ran).toEqual(['round:a']);
  });

  it('still skips a calculator downstream of a failed one (C48)', () => {
    const s = sched(
      [
        quick('round:bad', { reads: ['decisions'], cadence: { onChange: ['basis', 'profiles'] }, compute: () => { throw new Error('boom'); } }),
        quick('refined:bad', { reads: [{ calculator: 'round:bad' }] }),
        quick('fine'),
      ],
      [],
    );
    const r = s.run(at(0, { basis: A, profiles: SNAPS }), { force: ['round:bad', 'refined:bad', 'fine'] });
    expect([r.ran, r.errors.map((e) => e.id)]).toEqual([['fine'], ['round:bad']]);
  });
});
