// `race-hazard`'s lobby factor and planning's target (simulator switch Task H round 2; Task B's report Q1, Q2, Task D's
// report; SP4.3b spec §5.2; C3, C43, C47, C62d; R92):
// - `lobbyFactorAt(view)` is the one owner of the lobby's factor: the received setting mapped through the run's config
//   (`RACE_HAZARD_CONFIG.read(view)`, so a `config.json` override reaches it, C47); a setting not received is unknown (C3);
// - `hazardTableFrom` reads the factor from its context (`ctx.lobbyFactor`), never the setting (`ctx.safetyCar`); absent
//   or `null` → the table is unknown, and so `raceModelOf`'s model (C3);
// - the unit's as-of form and the builder agree on one view: one mapping (C43);
// - `raceHazardFromProfiles` takes a target: `'next'` reads the refined outputs' `next` values, as planning does
//   everywhere (R92).
// The factors here are planted overrides (no research value is pinned): what comes back is what the config holds.
import { known, unknown, type GameSettings, type Known, type ModelContext, type RaceHazardTable, type TrackHazard } from '@pitwall/domain';
import { asOfNow, type AsOfView, type EngineView } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { engineView } from '../../../../test-support/builders/index.ts';
import { RACE_HAZARD_CONFIG } from '../../src/race-hazard/config.ts';
import { hazardTableFrom, raceHazardFromProfiles } from '../../src/race-hazard/from-profiles.ts';
import { lobbyFactorAt } from '../../src/race-hazard/lobby.ts';
import { RACE_HAZARD_REFINED } from '../../src/race-hazard/refined.ts';
import { modelValuesOf } from '../../src/shared/model-values/index.ts';
import { raceModelOf } from '../../src/shared/race-model/index.ts';
import { openSpan, QUALIFYING } from '../situated.ts';
import { contextOf, declaredRace, known$ } from '../shared/race-model/support.ts';
import { refinedOutputs, trackWith, withHazardProfiles, type Refined } from './support.ts';

type Level = GameSettings['safetyCar'];
const LEVELS: readonly Level[] = ['off', 'reduced', 'standard', 'increased'];

/** Planted factors, other than the declared defaults: an override the run's config holds (C47). */
const REDUCED = 0.3;
const INCREASED = 2.2;
const OVERRIDE: EngineView['config'] = { [RACE_HAZARD_CONFIG.key]: { reducedFactor: REDUCED, increasedFactor: INCREASED } };

/** The factor a level maps to under the override. */
const overridden: Readonly<Record<Level, number>> = { off: 0, reduced: REDUCED, standard: 1, increased: INCREASED };

/** `view` with the lobby's SC setting `level` (everything else kept). */
const atLevel = (view: EngineView, level: Level): EngineView => ({
  ...view,
  live: { ...view.live, session: { ...view.live.session, settings: { ...view.live.session.settings, safetyCar: level } } },
});

/** `asOf` whose session's SC setting was not received: `unknown('notReceived')`, or the field absent (reads as not received). */
const notReceived = (asOf: AsOfView, how: 'unknown' | 'absent'): AsOfView => {
  if (how === 'unknown') return { ...asOf, fixed: { ...asOf.fixed, safetyCar: unknown('notReceived') } };
  const { safetyCar: _absent, ...fixed } = asOf.fixed;
  return { ...asOf, fixed: fixed as AsOfView['fixed'] };
};

/** The 20-car race of the builder tests (the declared run snapshot, its refined outputs), the run's config `OVERRIDE`. */
const RACE = declaredRace(OVERRIDE);
const M = modelValuesOf(RACE.points);

/** The race's hazard table at a context carrying `lobbyFactor` (the rest of the context the builder tests'). */
const tableAt = (lobbyFactor: number | null): Known<RaceHazardTable> => hazardTableFrom(M, RACE.roles, contextOf(RACE.view, { lobbyFactor }));

/** `actual`'s every lap is `k` × `base`'s, its durations `base`'s. */
function expectScaled(actual: RaceHazardTable, base: RaceHazardTable, k: number, label: string): void {
  expect(actual.byLap.map((b) => b.lap), label).toEqual(base.byLap.map((b) => b.lap));
  actual.byLap.forEach((b, i) => {
    expect(b.sc, `${label} lap ${b.lap} sc`).toBeCloseTo(k * base.byLap[i]!.sc, 12);
    expect(b.vsc, `${label} lap ${b.lap} vsc`).toBeCloseTo(k * base.byLap[i]!.vsc, 12);
  });
  expect(actual.durationLaps, `${label} durations`).toEqual(base.durationLaps);
}

describe('lobbyFactorAt: the one owner of the lobby factor (C43, C47, C3)', () => {
  it('maps the received setting through the run’s config: off 0, standard 1, reduced and increased the config’s', () => {
    for (const level of LEVELS) {
      const view = atLevel(RACE.view, level);
      for (const [form, v] of [['live view', view], ['as-of view', asOfNow(view)]] as const) {
        const f = lobbyFactorAt(v);
        expect(f.known, `${level} ${form}`).toBe(true);
        expect(known$(f), `${level} ${form}`).toBe(overridden[level]);
      }
    }
  });

  it('without an override: the declared factors', () => {
    const plain = engineView({ session: { settings: { safetyCar: 'reduced' } } });
    expect(known$(lobbyFactorAt(plain))).toBe(RACE_HAZARD_CONFIG.defaults.reducedFactor);
    const increased = atLevel(plain, 'increased');
    expect(known$(lobbyFactorAt(asOfNow(increased)))).toBe(RACE_HAZARD_CONFIG.defaults.increasedFactor);
  });

  it('a setting not received → unknown (notReceived), never standard', () => {
    const asOf = asOfNow(atLevel(RACE.view, 'standard'));
    for (const how of ['unknown', 'absent'] as const) expect(lobbyFactorAt(notReceived(asOf, how)), how).toEqual(unknown('notReceived'));
  });
});

describe('hazardTableFrom reads the context’s lobby factor (C3, C43, C47)', () => {
  it('every lap’s SC and VSC chance is the factor × the table at factor 1; the durations do not scale; the table carries the factor', () => {
    const base = known$(tableAt(1), 'table at 1');
    expect(base.lobbyFactor).toBe(1);
    for (const k of [0, 0.37, 1.8]) {
      const table = known$(tableAt(k), `table at ${k}`);
      expect(table.lobbyFactor).toBe(k);
      expectScaled(table, base, k, `factor ${k}`);
    }
  });

  it('an override of reducedFactor reaches the table’s rates through a context carrying lobbyFactorAt', () => {
    const view = atLevel(RACE.view, 'reduced');
    const lobby = known$(lobbyFactorAt(view), 'lobby');
    expect(lobby).toBe(REDUCED);
    const table = known$(hazardTableFrom(M, RACE.roles, contextOf(view, { lobbyFactor: lobby })), 'table');
    expectScaled(table, known$(tableAt(1)), REDUCED, 'reduced (overridden)');
  });

  it('reads the factor, not the setting: the context’s safetyCar changes nothing', () => {
    const base = known$(tableAt(1));
    for (const level of LEVELS) {
      const withSetting = { ...contextOf(RACE.view, { lobbyFactor: 1 }), safetyCar: level } as ModelContext;
      expectScaled(known$(hazardTableFrom(M, RACE.roles, withSetting), level), base, 1, `safetyCar ${level}, factor 1`);
    }
  });

  it('the factor null or absent → the table unknown, and raceModelOf’s model unknown (C3)', () => {
    expect(tableAt(null).known, 'null').toBe(false);
    const { lobbyFactor: _absent, ...rest } = contextOf(RACE.view, { lobbyFactor: 1, safetyCar: 'standard' });
    expect(hazardTableFrom(M, RACE.roles, rest as ModelContext).known, 'absent').toBe(false);
    expect(raceModelOf(M, RACE.roles, contextOf(RACE.view, { lobbyFactor: null })).known, 'raceModelOf').toBe(false);
    // the same context with a factor gives a model: the factor alone made it unknown
    expect(raceModelOf(M, RACE.roles, contextOf(RACE.view, { lobbyFactor: 1 })).known, 'raceModelOf at 1').toBe(true);
  });
});

describe('the unit and the builder agree on one view (one mapping, C43)', () => {
  it('per setting: raceHazardFromProfiles and hazardTableFrom at lobbyFactorAt(view) give the same factor and chances', () => {
    for (const level of LEVELS) {
      const view = atLevel(RACE.view, level);
      const lobby = known$(lobbyFactorAt(view), `${level} lobby`);
      const unit = known$(raceHazardFromProfiles(asOfNow(view), 'live'), `${level} unit`);
      const table = known$(hazardTableFrom(M, RACE.roles, contextOf(view, { lobbyFactor: lobby })), `${level} table`);
      expect(unit.lobbyFactor, level).toBe(lobby);
      expect(table.lobbyFactor, level).toBe(lobby);
      expect(unit.byLap.map((b) => b.lap), level).toEqual(table.byLap.map((b) => b.lap));
      unit.byLap.forEach((b, i) => {
        expect(b.sc, `${level} lap ${b.lap} sc`).toBeCloseTo(table.byLap[i]!.sc, 12);
        expect(b.vsc, `${level} lap ${b.lap} vsc`).toBeCloseTo(table.byLap[i]!.vsc, 12);
      });
    }
  });

  it('a setting not received: the unit unknown, lobbyFactorAt unknown, so the context’s factor null and the table unknown', () => {
    const asOf = notReceived(asOfNow(atLevel(RACE.view, 'standard')), 'unknown');
    expect(raceHazardFromProfiles(asOf, 'live').known).toBe(false);
    const lobby = lobbyFactorAt(asOf);
    expect(lobby.known).toBe(false);
    expect(tableAt(lobby.known ? lobby.value : null).known).toBe(false);
  });
});

describe('raceHazardFromProfiles takes a target: planning reads the next session’s values (R92)', () => {
  /** A file whose shape is flat: every lap's chance is the refined rate itself. */
  const FLAT: TrackHazard = {
    races: 4,
    lapOne: { sc: 0.3, vsc: 0.2 },
    byFraction: [
      { upTo: 0.5, sc: 0.3, vsc: 0.2 },
      { upTo: 1, sc: 0.3, vsc: 0.2 },
    ],
    durationLaps: { sc: [0.25, 0.25, 0.25, 0.25], vsc: [1] },
  };
  const LIVE: Refined = { sc: 0.02, vsc: 0.008, scLaps: 4, vscLaps: 2 };
  const NEXT: Refined = { sc: 0.035, vsc: 0.004, scLaps: 5.5, vscLaps: 1.5 };
  const RACE_LAPS = 30;

  /**
   * The planning view (C62d): an ended qualifying session as of its end, `fixed.totalLaps` the race's entered laps; its
   * refined outputs' `live` are `LIVE`'s, their `next` `NEXT`'s.
   */
  function planningView(): AsOfView {
    const ended = engineView({
      situation: { weekendPhase: QUALIFYING, byMachine: { 'weekend-phase': [openSpan('weekend-phase', 'qualifying')], 'session-phase-qualifying': [openSpan('session-phase-qualifying', 'finished')] } },
      session: { totalLaps: 0, settings: { safetyCar: 'standard' } },
      track: trackWith(known({ value: FLAT, source: 'test' }, 0)),
    });
    const base = withHazardProfiles(ended, LIVE, RACE_LAPS);
    const outputs = new Map(base.outputs);
    for (const [id, out] of refinedOutputs(NEXT)) {
      if (id === RACE_HAZARD_REFINED) continue;
      const live = base.outputs.get(id) as Known<{ live: unknown; next: unknown }>;
      const next = out as Known<{ live: unknown; next: unknown }>;
      if (!live.known || !next.known) throw new Error(`no refined output ${id}`);
      outputs.set(id, known({ ...live.value, next: next.value.next }, 0));
    }
    const now = asOfNow({ ...base, outputs });
    return { ...now, fixed: { ...now.fixed, totalLaps: known(RACE_LAPS, 0) } };
  }

  const mean = (pmf: readonly number[]): number => pmf.reduce((s, p, i) => s + p * (i + 1), 0);

  it('target next: every lap at the next rates, the durations at the next means; target live: the live ones', () => {
    const view = planningView();
    for (const [target, r] of [['next', NEXT], ['live', LIVE]] as const) {
      const out = known$(raceHazardFromProfiles(view, target), target);
      expect(out.byLap.map((b) => b.lap), target).toEqual(Array.from({ length: RACE_LAPS }, (_, i) => i + 1));
      for (const b of out.byLap) {
        expect(b.sc, `${target} lap ${b.lap} sc`).toBeCloseTo(r.sc, 12);
        expect(b.vsc, `${target} lap ${b.lap} vsc`).toBeCloseTo(r.vsc, 12);
      }
      expect(mean(out.durationLaps.sc), `${target} scLaps`).toBeCloseTo(r.scLaps, 2);
      expect(mean(out.durationLaps.vsc), `${target} vscLaps`).toBeCloseTo(r.vscLaps, 2);
    }
  });
});
