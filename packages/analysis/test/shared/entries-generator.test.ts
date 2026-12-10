// Race model Plan 2 P1: the entry generator's rules (P0 step 7 "τ generation"; math §3.2, §4.2–4.3; R61, R68, R74,
// R77; review J6, K1, K9, M2, M10, N2, N3), on synthetic declarations and over the real catalogue:
// - kind 1 (a term with its own level): `<key>.tauRound` and `<key>.tauSession` on every profile of the entry's type
//   (scope each, so the population profiles too: each profile's τ is parented by its population's), each with its
//   `.tauBetween` on the population (the spread of log τ between profiles; R61); kinds 2, 3 and 'deferred' none;
// - `between`: `<key>.tauBetween` on the population;
// - a per-setting entry (`isPerRaceLength`, R68): `<key>#<rl>` for the six settings (same type, scope, estimator,
//   kind, unit, range, frames and teaches; parent the pooled key, spread `<key>.raceLengthBetween` on the population);
//   for kind 1 only each `<key>#<rl>`'s own `.tauRound` and `.tauSession` (R74; review N2), each with its `.tauBetween`
//   (R61; supervisor ruling); the pooled key keeps its own τs (R77);
// - a driver entry's population entries (τ between spreads, race-length spread) are held by `driver:ai-population` and
//   `driver:defaults` when it acts on both kinds of frames (review K9, N3), by the AI driver population alone when the
//   game makes it AI-only; no `.ai`/`.human` suffix;
// - every generated spread is kind 3 and declared neutral; no τ is generated that the unit declares by name (review J6).
import { readFileSync } from 'node:fs';
import { isDeferred, isPerRaceLength, known, RACE_LENGTHS, type EntryDeclaration, type EntryKey, type ProfileId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import { generatedOf, withTau } from '../../src/shared/entries/tau.ts';

const entry = (key: EntryKey, over: Partial<EntryDeclaration> = {}): EntryDeclaration => ({
  key,
  type: 'track',
  owner: key.split('.')[0] ?? key,
  estimator: key,
  unit: 'ms',
  range: [0, 40_000],
  scope: 'each',
  declared: { value: known(20_000, 0), spread: 5_000, from: { kind: 'neutral', note: 'test' } },
  kind: 1,
  between: true,
  teaches: ['race'],
  conditions: [],
  ...over,
});

const keysOf = (es: readonly EntryDeclaration[]): EntryKey[] => es.map((e) => e.key).sort();
const byKey = (es: readonly EntryDeclaration[]): Map<EntryKey, EntryDeclaration> => new Map(es.map((e) => [e.key, e]));
const holdersOf = (e: EntryDeclaration | undefined): readonly ProfileId[] => e?.holders ?? (e?.holder === undefined ? [] : [e.holder]);
const tausOf = (key: EntryKey): EntryKey[] => [`${key}.tauRound`, `${key}.tauRound.tauBetween`, `${key}.tauSession`, `${key}.tauSession.tauBetween`];

describe('the τ generator on synthetic entries (R61; P0 step 7)', () => {
  it('kind 1: a round and a session τ on every profile of its type, each with its tauBetween on the population; between → tauBetween', () => {
    const lane = entry('pit-loss.laneMs.green');
    expect(keysOf(generatedOf(lane))).toEqual([...tausOf(lane.key), `${lane.key}.tauBetween`].sort());
    const g = byKey(generatedOf(lane));
    for (const level of ['tauRound', 'tauSession']) {
      const tau = g.get(`${lane.key}.${level}`);
      expect(tau, level).toMatchObject({ type: 'track', scope: 'each', kind: 3, between: true, estimator: lane.estimator, owner: lane.owner });
      expect(holdersOf(tau), level).toEqual([]);
      const tb = g.get(`${lane.key}.${level}.tauBetween`);
      expect(tb, `${level}.tauBetween`).toMatchObject({ type: 'track', scope: 'population', holder: 'track:population', kind: 3, unit: 'dimensionless' });
    }
    expect(g.get(`${lane.key}.tauBetween`)).toMatchObject({ scope: 'population', holder: 'track:population', kind: 3, unit: 'ms' });
  });

  it("a τ's unit is the entry's levelUnit where it declares one, else the entry's unit", () => {
    expect(byKey(generatedOf(entry('fuel.base', { unit: 'kgPerLap', levelUnit: 'dimensionless' }))).get('fuel.base.tauRound')?.unit).toBe('dimensionless');
    expect(byKey(generatedOf(entry('pit-stop.stopMs'))).get('pit-stop.stopMs.tauSession')?.unit).toBe('ms');
  });

  it.each([2, 3, 'deferred'] as const)('kind %s: no level τ; between still gives tauBetween', (kind) => {
    const e = entry('tyre-pace.freshOffset', { kind, type: 'tyre', ...(kind === 2 ? { in: 'driver-pace.offset' } : {}) });
    expect(keysOf(generatedOf(e))).toEqual(['tyre-pace.freshOffset.tauBetween']);
    expect(byKey(generatedOf(e)).get('tyre-pace.freshOffset.tauBetween')).toMatchObject({ holder: 'tyre:population' });
    expect(generatedOf({ ...e, between: false })).toEqual([]);
  });

  it('a kind-1 entry without between: its level τs only', () => {
    expect(keysOf(generatedOf(entry('race-hazard.sc', { between: false })))).toEqual(tausOf('race-hazard.sc').sort());
  });

  it('every generated spread is kind 3, declared neutral, with no expected value and no race-length condition', () => {
    for (const g of generatedOf(entry('x.y', { conditions: ['raceLength', 'neutralisation'] }))) {
      if (g.key.includes('#') && !/\.(tau\w+|raceLengthBetween)$/.test(g.key)) continue;
      expect(g.kind, g.key).toBe(3);
      expect(g.declared.from.kind, g.key).toBe('neutral');
      expect(g.expected, g.key).toBeUndefined();
      expect(g.conditions, g.key).toEqual([]);
    }
  });

  it('no .ai or .human suffix anywhere', () => {
    const driver = entry('pit-stop.noiseMs', { type: 'driver', frames: 'both', conditions: ['raceLength'] });
    for (const g of generatedOf(driver)) expect(g.key, g.key).not.toMatch(/\.(ai|human)(\.|#|$)/);
  });
});

describe('driver entries: their population entries are held by both driver populations (review K9, N3)', () => {
  const both = entry('pit-stop.stopMs', { type: 'driver', frames: 'both', conditions: ['raceLength'] });
  const ai = entry('driver-pace.aiOnlyTerm', { type: 'driver', frames: 'ai', conditions: ['raceLength'] });

  it('frames both: every τ tauBetween, the entry\'s tauBetween and its raceLengthBetween are held by driver:ai-population and driver:defaults', () => {
    for (const g of generatedOf(both).filter((x) => x.scope === 'population')) {
      expect([...holdersOf(g)].sort(), g.key).toEqual(['driver:ai-population', 'driver:defaults']);
      expect(g.frames, g.key).toBe('both');
    }
    const g = byKey(generatedOf(both));
    for (const key of ['pit-stop.stopMs.tauBetween', 'pit-stop.stopMs.tauRound.tauBetween', 'pit-stop.stopMs.tauSession.tauBetween', 'pit-stop.stopMs.raceLengthBetween']) {
      expect(g.has(key), key).toBe(true);
    }
  });

  it('frames ai: held by the AI driver population alone', () => {
    for (const g of generatedOf(ai).filter((x) => x.scope === 'population')) expect(holdersOf(g), g.key).toEqual(['driver:ai-population']);
  });

  it('every each-entry it generates keeps the entry\'s frames', () => {
    for (const g of generatedOf(both).filter((x) => x.scope === 'each')) expect(g.frames, g.key).toBe('both');
  });
});

describe('per-setting entries (R68, R74, R77; review K1, M2, N2)', () => {
  const kind1 = entry('fuel.base', { unit: 'kgPerLap', range: [0.5, 4], levelUnit: 'dimensionless', conditions: ['raceLength'], teaches: ['practice', 'qualifying', 'race'] });
  const kind2 = entry('track-evolution.fuelEffect', { kind: 2, in: 'track-evolution.evolution', conditions: ['raceLength'] });

  it('a kind-1 per-setting entry: the pooled τs (R77), six settings each with its own τs and their tauBetween (R74, R61), one raceLengthBetween', () => {
    const want = [
      ...tausOf('fuel.base'),
      'fuel.base.tauBetween',
      ...RACE_LENGTHS.flatMap((rl) => [`fuel.base#${rl}`, ...tausOf(`fuel.base#${rl}`)]),
      'fuel.base.raceLengthBetween',
    ];
    expect(keysOf(generatedOf(kind1))).toEqual(want.sort());
  });

  it('a kind-2 per-setting entry: six settings and one raceLengthBetween, no τ of its own or of a setting (review N2)', () => {
    const want = ['track-evolution.fuelEffect.tauBetween', ...RACE_LENGTHS.map((rl) => `track-evolution.fuelEffect#${rl}`), 'track-evolution.fuelEffect.raceLengthBetween'];
    expect(keysOf(generatedOf(kind2))).toEqual(want.sort());
  });

  it('each <key>#<rl> is the pooled entry under its own key: same type, scope, estimator, kind, unit, range, frames and teaches; not itself per setting', () => {
    for (const source of [kind1, kind2, entry('driver-pace.raceMode', { type: 'driver', frames: 'both', kind: 2, in: 'driver-pace.offset', conditions: ['sessionKind', 'raceLength'] })]) {
      const g = byKey(generatedOf(source));
      for (const rl of RACE_LENGTHS) {
        const copy = g.get(`${source.key}#${rl}`);
        expect(copy, `${source.key}#${rl}`).toMatchObject({
          type: source.type, scope: source.scope, estimator: source.estimator, owner: source.owner, kind: source.kind, unit: source.unit,
          range: source.range, teaches: source.teaches, ...(source.frames === undefined ? {} : { frames: source.frames }),
        });
        expect(isPerRaceLength(copy as EntryDeclaration), `${source.key}#${rl}`).toBe(false);
        expect(copy?.conditions, `${source.key}#${rl}`).toEqual(source.conditions.filter((c) => c !== 'raceLength'));
      }
    }
  });

  it("a generated <key>#<rl>'s declared default is R76's: the pooled declared value ± √(spread² + declared raceLengthBetween²), from naming the pooled key (C62a; math §4.3; P1 review fix 1)", () => {
    const fromFile = entry('pit-loss.laneMs', {
      conditions: ['raceLength'],
      declared: { file: 'track', field: 'pitLossMs', spread: 2_000, from: { kind: 'file', note: 'the track file' } },
    });
    for (const source of [kind1, kind2, fromFile]) {
      const g = byKey(generatedOf(source));
      const rlb = g.get(`${source.key}.raceLengthBetween`)?.declared;
      if (rlb === undefined || !('value' in rlb) || !rlb.value.known) throw new Error(`${source.key}: no declared raceLengthBetween`);
      const want = Math.hypot(source.declared.spread, rlb.value.value);
      for (const rl of RACE_LENGTHS) {
        const d = g.get(`${source.key}#${rl}`)?.declared;
        if (d === undefined) throw new Error(`${source.key}#${rl}: not generated`);
        const { spread: _s, from: _f, ...value } = source.declared;
        const { spread, from, ...got } = d;
        // the pooled declared value (or the same file field), untouched
        expect(got, `${source.key}#${rl}`).toEqual(value);
        expect(Math.abs(spread - want) / want, `${source.key}#${rl} spread ${spread}, want ${want}`).toBeLessThan(1e-5);
        expect(spread, `${source.key}#${rl}`).toBeGreaterThan(source.declared.spread);
        expect(from.kind, `${source.key}#${rl}`).toBe(source.declared.from.kind);
        expect(from.note, `${source.key}#${rl}`).toContain(source.key);
      }
    }
  });

  it('a setting has no tauBetween of its own: its spread around the pooled value is raceLengthBetween', () => {
    for (const g of generatedOf(kind1)) expect(g.key, g.key).not.toMatch(/#[a-zA-Z]+\.tauBetween$/);
  });

  it('raceLengthBetween lives on the population of the entry\'s type, in the entry\'s unit', () => {
    expect(byKey(generatedOf(kind2)).get('track-evolution.fuelEffect.raceLengthBetween')).toMatchObject({ scope: 'population', holder: 'track:population', kind: 3, unit: 'ms' });
    const tyre = entry('tyre-pace.lossPerPct', { type: 'tyre', unit: 'msPerPct', kind: 2, in: 'wear-factors.trackCorrection.<compound>', conditions: ['raceLength'] });
    expect(byKey(generatedOf(tyre)).get('tyre-pace.lossPerPct.raceLengthBetween')).toMatchObject({ holder: 'tyre:population', unit: 'msPerPct' });
  });

  it('an entry without the race-length condition gets no per-setting entry', () => {
    expect(generatedOf(entry('pit-stop.stopMs')).filter((g) => g.key.includes('#') || g.key.endsWith('.raceLengthBetween'))).toEqual([]);
  });

  it('the generator reads the setting through isPerRaceLength, not its own check (one way per quantity)', () => {
    const source = readFileSync(new URL('../../src/shared/entries/tau.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/includes\(\s*'raceLength'\s*\)/);
    expect(source).toMatch(/isPerRaceLength/);
  });
});

describe('no τ the unit declares by name is generated (review J6)', () => {
  it('withTau: a key the unit declares is never generated, nor its own spreads beside it', () => {
    const named = entry('session-levels.base.tauRound', { scope: 'population', holder: 'track:population', kind: 3, between: false });
    const base = entry('session-levels.base', { levelUnit: 'pctLap' });
    const keys = keysOf(withTau([named, base]));
    expect(keys.filter((k) => k === 'session-levels.base.tauRound')).toHaveLength(1);
    expect(keys).not.toContain('session-levels.base.tauRound.tauBetween');
    // the session τ the unit does not declare is generated
    expect(keys).toContain('session-levels.base.tauSession');
  });

  it('the catalogue: session-levels.base gets no τ beside its named .base.tauSession and .base.tauRound, each track\'s own (R61), and their between spreads', () => {
    const levels = ALL_ENTRIES.filter((e) => /^session-levels\.base\.tau(Round|Session)/.test(e.key));
    expect(keysOf(levels)).toEqual([
      'session-levels.base.tauRound',
      'session-levels.base.tauRound.tauBetween',
      'session-levels.base.tauSession',
      'session-levels.base.tauSession.tauBetween',
    ]);
    for (const e of levels.filter((x) => !x.key.endsWith('.tauBetween'))) expect(e, e.key).toMatchObject({ scope: 'each', unit: 'pctLap' });
    for (const e of levels.filter((x) => x.key.endsWith('.tauBetween'))) expect(e, e.key).toMatchObject({ scope: 'population', holder: 'track:population', unit: 'dimensionless' });
  });
});

describe('the catalogue as generated (R61, R68, R74; review K1, K9, N2, N3)', () => {
  const ALL = byKey(ALL_ENTRIES);
  /** The entries a unit declares (not generated): every key but the generated spreads and per-setting values. */
  const DECLARED = ALL_ENTRIES.filter((e) => !e.key.includes('#') && !/\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/.test(e.key));
  const POPULATION_OF: Readonly<Record<string, readonly ProfileId[]>> = {
    track: ['track:population'], car: ['car:population'], tyre: ['tyre:population'],
  };
  const populationsOf = (e: EntryDeclaration): readonly ProfileId[] =>
    e.type === 'driver' ? (e.frames === 'ai' ? ['driver:ai-population'] : ['driver:ai-population', 'driver:defaults']) : (POPULATION_OF[e.type] ?? []);

  it('every kind-1 entry has a round and a session τ, each each-scoped with its tauBetween on its population(s); session-levels.base its named ones', () => {
    for (const e of DECLARED.filter((x) => x.kind === 1)) {
      for (const level of ['tauRound', 'tauSession']) {
        const tau = ALL.get(`${e.key}.${level}`);
        expect(tau, `${e.key}.${level}`).toBeDefined();
        if (e.key === 'session-levels.base') continue;
        expect(tau?.scope, `${e.key}.${level}`).toBe('each');
        expect([...holdersOf(ALL.get(`${e.key}.${level}.tauBetween`))].sort(), `${e.key}.${level}.tauBetween`).toEqual([...populationsOf(e)].sort());
      }
    }
  });

  it("kinds 2, 3 and 'deferred' have no level τ", () => {
    for (const e of DECLARED.filter((x) => x.kind !== 1)) {
      expect(ALL.has(`${e.key}.tauRound`), e.key).toBe(false);
      expect(ALL.has(`${e.key}.tauSession`), e.key).toBe(false);
    }
  });

  it("the plan's gains and losses: these kind-1 entries have level τs, car-pace.offset, driver-pace.raceMode, wear-factors.tyre and tyre-pace.* none", () => {
    for (const key of ['fuel.base', 'fuel.burnFactor', 'fuel.sc', 'imperfection.scale', 'imperfection.shape', 'pit-stop.levelMs.1', 'pit-stop.driverLevelOdds.1', 'pit-stop.repairMs', 'pit-stop.releaseGapMs', 'pit-loss.inLapShare', 'race-interaction.racecraft', 'track-evolution.evolution', 'wear-factors.driver', 'wear-terms.neutralised.sc']) {
      expect(ALL.has(`${key}.tauRound`), key).toBe(true);
    }
    for (const key of ['car-pace.offset', 'driver-pace.raceMode', 'wear-factors.tyre', 'tyre-pace.freshOffset', 'tyre-pace.lossPerPct']) expect(ALL.has(`${key}.tauRound`), key).toBe(false);
  });

  it('every between entry has its tauBetween on its population(s); a driver entry\'s on both driver populations where it acts on both frames', () => {
    for (const e of DECLARED.filter((x) => x.between)) {
      const tb = ALL.get(`${e.key}.tauBetween`);
      expect(tb, `${e.key}.tauBetween`).toBeDefined();
      if (e.scope === 'each') expect([...holdersOf(tb)].sort(), `${e.key}.tauBetween`).toEqual([...populationsOf(e)].sort());
    }
    expect([...holdersOf(ALL.get('driver-pace.offset.tauBetween'))].sort()).toEqual(['driver:ai-population', 'driver:defaults']);
  });

  it('every per-setting entry has its six settings and its raceLengthBetween on its population(s); kind 1 only, each setting its own τs', () => {
    const perSetting = DECLARED.filter((e) => isPerRaceLength(e));
    expect(perSetting.map((e) => e.key)).toEqual(expect.arrayContaining(['tyre-pace.lossPerPct', 'fuel.base', 'fuel.sc', 'track-evolution.evolution', 'race-hazard.sc', 'incident-rates.retirement', 'driver-pace.raceMode']));
    for (const e of perSetting) {
      expect([...holdersOf(ALL.get(`${e.key}.raceLengthBetween`))].sort(), `${e.key}.raceLengthBetween`).toEqual([...populationsOf(e)].sort());
      for (const rl of RACE_LENGTHS) {
        const k = `${e.key}#${rl}`;
        expect(ALL.get(k)?.kind, k).toBe(e.kind);
        expect(ALL.has(`${k}.tauRound`) && ALL.has(`${k}.tauSession`), k).toBe(e.kind === 1);
        expect(ALL.has(`${k}.tauRound.tauBetween`), k).toBe(e.kind === 1);
      }
    }
  });

  it("every catalogue <key>#<rl> declares R76's default: the pooled spread widened by the declared raceLengthBetween, from naming the pooled key (C62a; P1 review fix 1)", () => {
    for (const e of DECLARED.filter((x) => isPerRaceLength(x))) {
      const rlb = ALL.get(`${e.key}.raceLengthBetween`)?.declared;
      if (rlb === undefined || !('value' in rlb) || !rlb.value.known) throw new Error(`${e.key}: no declared raceLengthBetween`);
      const rate = e.unit === 'perLap' || e.unit === 'count'; // a rate's on the log-rate (R43; M7a Q2)
      const value = 'value' in e.declared && e.declared.value.known ? e.declared.value.value : Number.NaN;
      const want = rate ? Math.hypot(e.declared.spread, value * rlb.value.value) : Math.hypot(e.declared.spread, rlb.value.value);
      for (const rl of RACE_LENGTHS) {
        const d = ALL.get(`${e.key}#${rl}`)?.declared;
        expect(d === undefined ? NaN : Math.abs(d.spread - want) / want, `${e.key}#${rl}`).toBeLessThan(1e-5);
        expect(d?.from.note, `${e.key}#${rl}`).toContain(e.key);
      }
    }
  });

  it('no key holds two settings and no setting is none of the six', () => {
    for (const e of ALL_ENTRIES) {
      const parts = e.key.split('#');
      expect(parts.length, e.key).toBeLessThanOrEqual(2);
      if (parts.length === 2) expect(RACE_LENGTHS as readonly string[], e.key).toContain((parts[1] ?? '').split('.')[0]);
    }
  });

  // The generated spreads of a deferred value (`wet-pace.slope.tauBetween`, `wear-factors.trackCorrection.7.tauRound`)
  // are left out: the plan does not say whether they are deferred (an open question of P1's test phase).
  const SPREAD_OF = /^(.*?)(\.(tauRound|tauSession|tauBetween|raceLengthBetween))+$/;
  const isSpreadOfDeferred = (key: EntryKey): boolean => {
    const own = SPREAD_OF.exec(key)?.[1];
    if (own === undefined) return false;
    const e = ALL.get(own.split('#')[0] ?? own);
    return e?.kind === 'deferred' || /^wear-factors\.trackCorrection\.[78](#[a-zA-Z]+)?$/.test(own);
  };

  it("isDeferred over the catalogue: every 'deferred' entry and trackCorrection.7|8 on any track; no other entry on a slick, a track or a driver (R31, R57)", () => {
    for (const e of ALL_ENTRIES.filter((x) => !isSpreadOfDeferred(x.key))) {
      const profiles: ProfileId[] = e.scope === 'population' ? [...holdersOf(e)] : e.type === 'track' ? ['track:26', 'track:population'] : e.type === 'car' ? ['car:0'] : e.type === 'tyre' ? ['tyre:18', 'tyre:population'] : ['driver:ai:0', 'driver:person:dr', 'driver:defaults'];
      const deferredByKey = e.kind === 'deferred' || /^wear-factors\.trackCorrection\.[78](#[a-zA-Z]+)?$/.test(e.key);
      for (const p of profiles) expect(isDeferred(e, p, e.key), `${p} ${e.key}`).toBe(deferredByKey);
      if (e.type === 'tyre' && e.scope === 'each') for (const p of ['tyre:7', 'tyre:8']) expect(isDeferred(e, p, e.key), `${p} ${e.key}`).toBe(true);
    }
  });
});
