// `view.profiles` (contract C39, C62a, C62c; race-model M1, ruling after the F1 review): the run snapshot in force (the
// projection's newest `snapshotChosen`, else the session-start one; an unknown fingerprint is `notApplicable`), its start
// association with the projection's newest `association` decision per role applied, and the values of every profile that
// association names plus every population profile's; `at` 0. The scheduler builds it once per pass when the run has
// snapshots; a flashback that voids a decision falls back (C27a, C33).
import { describe, expect, it } from 'vitest';
import type { DecisionRecord, FrameNumber, GivenDecision, Known, ProfilesView } from '@pitwall/domain';
import { profilesOf, valueOf } from '../../src/calc/run-snapshot.ts';
import { SessionRunner, type DeepReadonly, type EngineView, type SchedulerInput, type StepResult } from '../../src/index.ts';
import { applyWith } from '../support/decisions.ts';
import { AI_77, chooseSnapshot, POPULATIONS, runSnapshots, SAM, SNAP_A, SNAP_B, START, UNASSIGN_ALEX } from '../support/profile-values.ts';
import { initFor } from '../support/run.ts';
import { after, timeline } from '../support/runner.ts';
import { inputOf, quick, sched } from '../support/scheduler.ts';

/** The decisions in the projection, in order, each on the next frame. */
const facts = (...given: GivenDecision[]): DecisionRecord[] => given.map((d, i) => ({ ...d, frame: (100 + i) as FrameNumber }) as DecisionRecord);

type Profiles = Known<DeepReadonly<ProfilesView>>;

/** The view a known `view.profiles` holds; throws on an unknown one. */
const shown = (p: Profiles | undefined): DeepReadonly<ProfilesView> => {
  if (p === undefined || !p.known) throw new Error(`profiles unknown: ${p === undefined ? 'absent' : p.reason}`);
  return p.value;
};

/** Which profiles a view holds values of, sorted. */
const held = (p: Profiles): string[] => Object.keys(shown(p).values).sort();

/** The profiles `START` names for a role, and every population. */
const NAMED_AT_START = ['track:3', 'car:0', 'car:1', 'tyre:16', 'driver:ai:5', 'driver:ai:6', 'driver:person:alex', ...POPULATIONS].sort();

describe('profilesOf (C39, C62a, C62c)', () => {
  it('start snapshot without a decision', () => {
    const p = profilesOf([], runSnapshots('A'));
    expect(shown(p).snapshot).toBe('A');
    expect(shown(p).association).toEqual(START);
    expect(shown(p).values['driver:ai:5']).toEqual(SNAP_A.values['driver:ai:5']);
  });

  it.each([
    ['B after A', [chooseSnapshot('A'), chooseSnapshot('B')], 'B'],
    ['A after B', [chooseSnapshot('B'), chooseSnapshot('A')], 'A'],
    ['B over the start snapshot', [chooseSnapshot('B')], 'B'],
  ] as const)('newest snapshotChosen wins: %s', (_, decisions, expected) => {
    const p = profilesOf(facts(...decisions), runSnapshots('A'));
    expect(shown(p).snapshot).toBe(expected);
    expect(shown(p).values['track:3']).toEqual((expected === 'A' ? SNAP_A : SNAP_B).values['track:3']);
  });

  it.each([
    ['the start fingerprint', [], 'Z'],
    ['a chosen fingerprint', [chooseSnapshot('Z')], 'A'],
    ['a chosen fingerprint after a known one', [chooseSnapshot('B'), chooseSnapshot('Z')], 'A'],
  ] as const)('unknown fingerprint is notApplicable: %s', (_, decisions, start) => {
    expect(profilesOf(facts(...decisions), runSnapshots(start))).toEqual({ known: false, reason: 'notApplicable' });
  });

  it('at is 0', () => {
    expect(profilesOf([], runSnapshots('A'))).toMatchObject({ known: true, at: 0 });
    expect(profilesOf(facts(chooseSnapshot('B'), AI_77), runSnapshots('A'))).toMatchObject({ known: true, at: 0 });
  });

  it('values hold only the profiles the association names and the population profiles', () => {
    // AI driver 77 and person sam are in the snapshot, but no role names them
    expect(held(profilesOf([], runSnapshots('A')))).toEqual(NAMED_AT_START);
  });

  it('an association decision changes the role\'s profile: the association and the values follow it', () => {
    const p = profilesOf(facts(AI_77), runSnapshots('A'));
    expect(shown(p).association).toEqual({ ...START, aiDriver: ['driver:ai:5', 'driver:ai:77'] });
    expect(held(p)).toEqual(NAMED_AT_START.filter((id) => id !== 'driver:ai:6').concat('driver:ai:77').sort());
    expect(shown(p).values['driver:ai:77']).toEqual(SNAP_A.values['driver:ai:77']);
  });

  it('the newest association decision per role applies; a decision for another role leaves the rest', () => {
    const p = profilesOf(facts(SAM, AI_77, UNASSIGN_ALEX), runSnapshots('A'));
    expect(shown(p).association).toEqual({ ...START, aiDriver: ['driver:ai:5', 'driver:ai:77'], humanDriver: ['driver:person:sam', null] });
    // an unassigned human role names no profile: it reads driver defaults, which every view holds
    expect(held(p)).toContain('driver:defaults');
    expect(held(p)).not.toContain('driver:person:alex');
    expect(held(p)).toContain('driver:person:sam');
    const back = profilesOf(facts(AI_77, { kind: 'association', role: { kind: 'aiDriver', car: 1 as never }, profile: 'driver:ai:6' }), runSnapshots('A'));
    expect(shown(back).association).toEqual(START);
  });

  it('association decisions apply to the snapshot in force, whichever it is', () => {
    const p = profilesOf(facts(AI_77, chooseSnapshot('B')), runSnapshots('A'));
    expect(shown(p).snapshot).toBe('B');
    expect(shown(p).association.aiDriver).toEqual(['driver:ai:5', 'driver:ai:77']);
    expect(shown(p).values['driver:ai:77']).toEqual(SNAP_B.values['driver:ai:77']);
  });

  it('valueOf reads a profile\'s value of a key from the view; absent profile or key → undefined', () => {
    const view = shown(profilesOf([], runSnapshots('A')));
    expect(valueOf(view, 'car:1', 'probe.entry')).toEqual(SNAP_A.values['car:1']!['probe.entry']);
    expect(valueOf(view, 'car:1', 'probe.other')).toBeUndefined();
    expect(valueOf(view, 'driver:ai:77', 'probe.entry')).toBeUndefined();
  });
});

const DECIDE_AT = 150;

/**
 * The runner tests' timeline with a `profiles` reader that declares `decisions` (C41) and runs every frame: the session
 * starts on snapshot A; at frame `DECIDE_AT` the user picks B and names AI driver 77 for car 1; the game then flashes
 * back to frame 100, which voids both (C27a).
 */
const scenario = (run: SchedulerInput['profiles']) => {
  const frames = timeline(300, [100, 250]);
  const scheduler = sched([quick('profiles-reader', { reads: ['decisions'], cadence: 'frame', compute: (v: EngineView) => v.profiles })]);
  const runner = new SessionRunner(initFor(frames), { attach: scheduler });
  const seen: Array<{ frameId: number; rewound: boolean; ran: boolean; profiles: Profiles }> = [];
  const onResult = (r: StepResult, frame: { frameId: number }) => {
    const { ran, outputs, errors } = scheduler.run(inputOf(r, { profiles: run }));
    expect(errors).toEqual([]);
    seen.push({ frameId: frame.frameId, rewound: r.delta.rewound !== undefined, ran: ran.includes('profiles-reader'), profiles: outputs.get('profiles-reader') as Profiles });
  };
  frames.forEach((f, i) => applyWith(runner, f, i === DECIDE_AT ? [chooseSnapshot('B'), AI_77] : undefined, onResult));
  const before = seen.length;
  for (const f of after(timeline(400, [100, 330]), 101, 300)) applyWith(runner, f, undefined, onResult);
  return { seen, before, runner };
};

describe('the scheduler\'s view.profiles (C39, C62a, C62c)', () => {
  it('no run snapshots (null): notApplicable on every frame', () => {
    const { seen } = scenario(null);
    expect(seen[0]!.ran).toBe(true);
    expect(seen.map((s) => (s.profiles.known ? 'known' : s.profiles.reason))).toEqual(seen.map(() => 'notApplicable'));
  });

  it('at is 0 on every frame', () => {
    const { seen } = scenario(runSnapshots('A'));
    expect(seen.map((s) => (s.profiles.known ? s.profiles.at : s.profiles.reason))).toEqual(seen.map(() => 0));
  });

  it('a snapshot and an association decision take effect from their frame on', () => {
    const { seen } = scenario(runSnapshots('A'));
    expect(shown(seen[0]!.profiles)).toMatchObject({ snapshot: 'A', association: START });
    expect(shown(seen[DECIDE_AT - 1]!.profiles)).toMatchObject({ snapshot: 'A', association: START });
    expect(seen[DECIDE_AT]).toMatchObject({ frameId: DECIDE_AT, ran: true });
    expect(shown(seen[DECIDE_AT]!.profiles).snapshot).toBe('B');
    expect(shown(seen[DECIDE_AT]!.profiles).association.aiDriver).toEqual(['driver:ai:5', 'driver:ai:77']);
    expect(held(seen[DECIDE_AT]!.profiles)).toContain('driver:ai:77');
    expect(held(seen[DECIDE_AT]!.profiles)).not.toContain('driver:ai:6');
  });

  it('a voided decision falls back: the start snapshot and the start association again (C27a, C33)', () => {
    const { seen, before, runner } = scenario(runSnapshots('A'));
    expect(seen[before]).toMatchObject({ rewound: true, ran: true });
    for (const s of seen.slice(before)) {
      expect(shown(s.profiles).snapshot).toBe('A');
      expect(shown(s.profiles).association).toEqual(START);
      expect(held(s.profiles)).toEqual(NAMED_AT_START);
    }
    expect(runner.state.history.decisions).toEqual([]);
  });
});
