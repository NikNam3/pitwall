// The shared strategy input (SP4.3b2 Task 6 rows 2 and 5; C43): `strategy`'s job conversions moved to
// `shared/strategy-input/` keep their values. Row 2 compares them with the snapshot of 4.3b1's job (`./former.ts`,
// `former-values.json`, written from `candidatesForRun` before the move); row 5 the config's key mapping (plan Global
// Constraints: Agreement).
//
// Ported in the simulator switch (Task D; R92; reviews A13, B3, B11, B13; Review focus 2; C33, C39, C41, C43, C51): the
// starting point carries the race model built from the refined values the roles name, so every view here carries the
// empty run snapshot (`withDeclaredProfiles`). Row 2's DP input and best policy changed by design (the tyre terms are the
// model's, P1, review B8; the DP on point values is Task E): that part of the 4.3b2 move's snapshot is retired (C82;
// lean tests: no numbers copied from an old output); its hazard and settings stay. New: the input's reads declare the
// refined and round outputs (`REFINED_AS_OF`, B3), `startOf` seeds exactly those from the live view (C41; `runAsOf`
// reuses them, Task Q), and after a flashback the input's starting point equals a run's without the undone frames.
import { type CarId, type Known, type StartingPoint } from '@pitwall/domain';
import { asOfNow, type CalculatorId, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { GAPS } from '../../../src/gaps/index.ts';
import { RACE_HAZARD } from '../../../src/race-hazard/id.ts';
import { SC_CALL_JOB } from '../../../src/sc-call/index.ts';
import { chainedInput } from '../../../src/shared/chained-draw/index.ts';
import { MODEL_ESTIMATORS, pointValuesOf, rolesOf } from '../../../src/shared/model-values/index.ts';
import { REFINED_AS_OF } from '../../../src/shared/refine/as-of.ts';
import { mcSettingsFrom, STRATEGY_INPUT_READS, strategyInputFrom } from '../../../src/shared/strategy-input/index.ts';
import { STRATEGY_JOB } from '../../../src/strategy/index.ts';
import { gapsOf, withGaps } from '../../gaps/output.ts';
import { STRATEGY_CONFIG } from '../../../src/strategy/config.ts';
import { RACE_INTERACTION_CONFIG } from '../../../src/race-interaction/config.ts';
import { RACE, viewAt, viewAtFrame } from '../../strategy/support.ts';
import { guardedView } from '../../../../engine/test/support/scheduler.ts';
import { withDeclaredProfiles } from '../../../../../test-support/builders/declared-profiles.ts';
import FORMER from './former-values.json' with { type: 'json' };
import { SNAPSHOT_LAP } from './former.ts';
import { movedRefined, refinedOutputsOf } from './model-support.ts';

type Former = {
  cars: { car: CarId }[];
  hazard: unknown;
  settings: { rivalRules: unknown; points: number[]; zTie: number; tieBand: number };
};
const former = FORMER as unknown as Former;

/** The strategy race's view on the leader's lap `lap`, with the empty run snapshot (R92). */
const raceView = (lap: number = SNAPSHOT_LAP): EngineView => withDeclaredProfiles(viewAt(RACE(), lap));

/** A known value, or the test fails with its reason. */
function valueOf<T>(k: Known<T>, what: string): T {
  if (!k.known) throw new Error(`${what}: unknown (${k.reason})`);
  return k.value;
}

/** A known starting point, or the test fails with its reason. */
const startOf = (start: Known<StartingPoint>, what: string): StartingPoint => valueOf(start, `${what}: the starting point`);

describe('shared strategy input', () => {
  // row 2 (ported, see the header): the hazard and the settings as the move left them
  // ported at the group merge: the former hazard came from race-hazard's old fit over the history, deleted by Task H (its
  // form on the profiles now, C82); our cars and the settings stay
  it("mcSettingsFrom gives strategy's former settings on the builder race; our cars as before", () => {
    const input = structuredClone(strategyInputFrom(raceView()));
    expect(former.cars.map((c) => c.car)).toEqual(input.ourCars);
    expect(mcSettingsFrom(input.config)).toEqual(former.settings);
  });

  // row 5
  it('mcSettingsFrom maps rivalScBoxChance, rivalScMinTyreAge, rivalReactionLaps and parses points', () => {
    const set = mcSettingsFrom({ [STRATEGY_CONFIG.key]: { rivalScBoxChance: 0.5, rivalScMinTyreAge: 7, rivalReactionLaps: 2, points: '10, 6,3 ,1', zTie: 3, tieBand: 0.1 } });
    expect(set).toEqual({ rivalRules: { q: 0.5, aMin: 7, reactionLaps: 2, coverRule: false, coverGapMs: 3_000 }, points: [10, 6, 3, 1], zTie: 3, tieBand: 0.1 });
    // without a section: the config's defaults
    const d = STRATEGY_CONFIG.defaults;
    expect(mcSettingsFrom({})).toEqual({
      rivalRules: { q: d.rivalScBoxChance, aMin: d.rivalScMinTyreAge, reactionLaps: d.rivalReactionLaps, coverRule: false, coverGapMs: RACE_INTERACTION_CONFIG.defaults.closeGapMs },
      points: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
      zTie: d.zTie,
      tieBand: d.tieBand,
    });
  });

  it("the live build's order is gaps' (SP4.3c Task 13, R34, O10): the strategy input reads gaps and passes its output to forecast-field", () => {
    expect(STRATEGY_INPUT_READS).toContainEqual({ calculator: GAPS });
    const view = raceView();
    const gaps = gapsOf(view);
    expect(gaps.intervals.length, 'gaps orders the field').toBeGreaterThan(3);
    // gaps' order with its 2nd and 3rd car swapped: the starting point follows it
    const intervals = [...gaps.intervals];
    [intervals[1], intervals[2]] = [intervals[2]!, intervals[1]!];
    const input = strategyInputFrom(withGaps(view, { ...gaps, intervals }));
    expect(input.start.known).toBe(true);
    if (input.start.known) expect(Array.from(input.start.value.order).slice(0, intervals.length)).toEqual(intervals.map((i) => i.carId));
  });

  it("one close gap (SP4.3c Task 3, C43, C47): the cover rule's gap is race-interaction's closeGapMs, filled by mcSettingsFrom; a strategy ruleGapMs is not read", () => {
    expect(RACE_INTERACTION_CONFIG.defaults.closeGapMs).toBe(3_000);
    expect(mcSettingsFrom({ [RACE_INTERACTION_CONFIG.key]: { closeGapMs: 1_750 } }).rivalRules.coverGapMs).toBe(1_750);
    expect(mcSettingsFrom({ [STRATEGY_CONFIG.key]: { ruleGapMs: 1_750 } }).rivalRules.coverGapMs).toBe(3_000);
  });
});

// The race model in the strategy input (simulator switch Task D; reviews A5, B3, B13; C41).
describe('the strategy input on the race model (simulator switch Task D)', () => {
  const REFINED_IDS: readonly CalculatorId[] = REFINED_AS_OF.map((u) => u.id);

  it("the reads declare every refined and round output the starting point reads (B3): the strategy input's, strategy's job's and sc-call's job's (B13)", () => {
    for (const id of REFINED_IDS) {
      expect(STRATEGY_INPUT_READS, `the strategy input: ${id}`).toContainEqual({ calculator: id });
      expect(STRATEGY_JOB.reads, `strategy's job: ${id}`).toContainEqual({ calculator: id });
      expect(SC_CALL_JOB.reads, `sc-call's job: ${id}`).toContainEqual({ calculator: id });
    }
  });

  it("startOf seeds exactly REFINED_AS_OF's outputs from the live view (guarded view, C41): a planted refined value reaches the points; no other output is read", () => {
    const base = raceView();
    // the live refined outputs, as the scheduler holds them, each live value moved by 1 %: the points follow only when
    // startOf seeds them (runAsOf reuses a seeded output, Task Q) and reads the race's `live` (review A5)
    const planted = movedRefined(refinedOutputsOf(base), 'live', 1.01);
    const outputs = new Map<CalculatorId, unknown>([...base.outputs, ...planted, [GAPS, gapsOf(base)]]);
    const view: EngineView = { ...base, outputs };
    const read = new Set<string>();
    const guarded = guardedView(view, STRATEGY_INPUT_READS, { unit: 'strategy-input', onRead: (path) => path.startsWith('outputs.') && read.add(path.slice('outputs.'.length)) });
    const sp = startOf(strategyInputFrom(guarded).start, 'the guarded input');
    // every refined and round output is seeded; nothing else but gaps' and race-hazard's is read
    for (const id of REFINED_IDS) expect(read.has(id), `seeded: ${id}`).toBe(true);
    for (const id of read) expect([...REFINED_IDS, GAPS, RACE_HAZARD], `read: ${id}`).toContain(id);
    // the points are the planted outputs' live values
    const asOf = { ...asOfNow(view), outputs: planted };
    const roles = valueOf(rolesOf(asOf), 'the roles');
    expect(sp.points, 'the planted live values').toEqual(valueOf(pointValuesOf(asOf, roles, 'live'), 'the planted points'));
    expect(sp.points, 'not the unplanted ones').not.toEqual(valueOf(pointValuesOf({ ...asOf, outputs: refinedOutputsOf(base) }, roles, 'live'), 'the points'));
    expect(sp.profileDraws, "the draw's inputs on the same outputs").toEqual(valueOf(chainedInput(asOf, MODEL_ESTIMATORS, 'live'), 'the chained input'));
  });

  it('without live refined outputs on the view the input runs them as of it: the same starting point as with them seeded', () => {
    const base = raceView();
    const seeded = { ...base, outputs: new Map([...base.outputs, ...refinedOutputsOf(base)]) };
    const a = startOf(strategyInputFrom(base).start, 'none seeded');
    const b = startOf(strategyInputFrom(seeded).start, 'seeded');
    expect(a.model, 'the point model').toBeDefined();
    expect(structuredClone(a)).toEqual(structuredClone(b));
  });

  // Review focus 2 (C33): after a flashback the starting point equals that of a run that never had the undone frames
  it('rewind: same starting point', () => {
    const race = RACE();
    // a flashback from the leader's lap 6 to its lap 4
    const target = race.framesOfLap(4)[30]!;
    const undone = race.framesOfLap(6)[30]!;
    const never = withDeclaredProfiles(viewAtFrame(race, target));
    const rewound: EngineView = withDeclaredProfiles({ ...viewAtFrame(race, target), delta: race.viewAt(target, { from: undone }).delta });
    expect(rewound.delta.rewound, 'the view is a rewind').toBeDefined();
    // each with the live refined outputs its scheduler holds (rebuilt by init on the rewind, C30)
    const withLive = (v: EngineView): EngineView => ({ ...v, outputs: new Map([...v.outputs, ...refinedOutputsOf(v)]) });
    const a = startOf(strategyInputFrom(withLive(rewound)).start, 'rewound');
    const b = startOf(strategyInputFrom(withLive(never)).start, 'never undone');
    expect(a.model, 'the point model').toBeDefined();
    expect(structuredClone(a)).toEqual(structuredClone(b));
  });

  it('our cars and every running rival have a model in the input (review focus 1: never-learned profiles read their parents)', () => {
    const sp = startOf(strategyInputFrom(raceView()).start, 'the input');
    expect(sp.model, 'the point model').toBeDefined();
    for (let k = 0; k < sp.cars; k++) if (sp.retired[k] === 0) expect(sp.model!.cars[k], `car ${k}`).not.toBeNull();
  });
});
