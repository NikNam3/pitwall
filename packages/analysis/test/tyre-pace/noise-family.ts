// R84 (run5 revision §2.3, §2.5; entry keys "Added by the run5 revision", "Retired", "Zero points"; math §3.1, §3.2;
// C62a, C86): the shared part of the three noise families' tests (`tyre-pace`, `wear-factors`, `fuel`). Each family
// replaces its retired per-driver noise key by a **field entry** (track each, kind 1, the field's levels, parent the
// track population's, declared as the retired key) and a **driver entry relative to the field** (driver each, a
// `factor` [0.2, 5] fitted in logs, kind 1, the driver role's level; AI parent its zero point, a person's driver
// defaults'; declared 1 ± 1.2, the catalogue's neutral minimum range / 4, supervisor ruling 2026-12-09). The field estimator runs in the AI stage before the driver estimator, which reads the
// field entry's session value (`levelReads`, R40's direction; R88). One function per family gives a driver role's
// noise: field × driver factor, with its sensitivities to both.
//
// Only declarations, the estimators' shape and the function are checked here; each family's measurement and
// recovery tests live in its own folder.
import { describe, expect, it } from 'vitest';
import type { EntryDeclaration, EntryKey, ProfileId, ProfileValue, SessionKind, SessionRef, ValueRef } from '@pitwall/domain';
import { chainOrder, type DeepReadonly, type Estimator, type ReadValue } from '@pitwall/engine/readers';
import { ALL_ENTRIES, ZERO_POINTS } from '../../src/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';

/** A driver role's noise as the family's function gives it: field × factor, ∂ / ∂ each of the two values read. */
export type DriverNoise = { value: number; sensitivities: Record<ValueRef, number> };

export type NoiseFamily = {
  unit: string;
  /** The retired key (run5 revision §2.5) and its estimator. */
  retired: { key: EntryKey; estimator: string };
  field: { key: EntryKey; estimator: string; unit: EntryDeclaration['unit']; range: readonly [number, number]; declared: { value: number; spread: number } };
  driver: { key: EntryKey; estimator: string; zeroPoint: string };
  /** The sessions the retired key taught: each new key teaches them (run5 revision §2.3). */
  teaches: readonly SessionKind[];
  estimators: () => readonly Estimator<unknown>[];
  /** The family's function: a driver role's noise on `track` (field × factor), the read forwarding `session` when given. */
  noiseOf: (read: ReadValue, track: ProfileId, driver: ProfileId, session?: DeepReadonly<SessionRef>) => DriverNoise | undefined;
};

const entry = (key: EntryKey): EntryDeclaration => {
  const d = ALL_ENTRIES.find((e) => e.key === key);
  if (d === undefined) throw new Error(`no entry ${key}`);
  return d;
};

const declared = (key: EntryKey): { value: number; spread: number } => {
  const d = entry(key);
  if (!('value' in d.declared) || !d.declared.value.known) throw new Error(`${key}: no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** The declarations, the retirement, the estimators' shape and the family's function (R84). */
export function describeNoiseFamily(f: NoiseFamily): void {
  const estimator = (id: string): Estimator<unknown> => {
    const e = f.estimators().find((x) => x.id === id);
    if (e === undefined) throw new Error(`no estimator ${id} in ${f.unit}`);
    return e;
  };

  describe(`${f.unit}: R84 declarations (the field entry and the driver entry against it)`, () => {
    it(`${f.field.key}: a track entry (each), ${f.field.unit} in [${f.field.range.join(', ')}], kind 1 with the field's levels (logs), declared as the retired key's ${f.field.declared.value} ± ${f.field.declared.spread}`, () => {
      const d = entry(f.field.key);
      expect([d.owner, d.estimator, d.type, d.scope, d.unit, d.range]).toEqual([f.unit, f.field.estimator, 'track', 'each', f.field.unit, f.field.range]);
      expect(d.kind).toBe(1);
      expect(d.levelUnit).toBe('dimensionless');
      expect(d.between).toBe(true);
      expect([...d.teaches].sort()).toEqual([...f.teaches].sort());
      expect(d.conditions).toEqual([]);
      expect(declared(f.field.key)).toEqual(f.field.declared);
    });

    it(`${f.driver.key}: a driver entry (each, both frames), a factor in [0.2, 5] fitted in logs, kind 1 with the driver role's level, declared 1 ± 1.2 (range / 4)`, () => {
      const d = entry(f.driver.key);
      expect([d.owner, d.estimator, d.type, d.scope, d.frames, d.unit, d.range]).toEqual([f.unit, f.driver.estimator, 'driver', 'each', 'both', 'factor', [0.2, 5]]);
      expect(d.kind).toBe(1);
      expect(d.levelUnit).toBe('dimensionless');
      expect(d.between).toBe(true);
      expect([...d.teaches].sort()).toEqual([...f.teaches].sort());
      expect(d.conditions).toEqual([]);
      expect(declared(f.driver.key)).toEqual({ value: 1, spread: 1.2 });
    });

    it(`both are kind 1: each has its generated round and session τ (R61)`, () => {
      for (const key of [f.field.key, f.driver.key]) for (const tau of ['tauRound', 'tauSession']) expect(ALL_ENTRIES.some((e) => e.key === `${key}.${tau}`), `${key}.${tau}`).toBe(true);
    });

    it(`the zero point ${f.driver.zeroPoint}: ${f.driver.key} = 1, the parent of every AI driver's value (the AI field's mean log factor is 0 by construction)`, () => {
      const z = ZERO_POINTS.find((x) => x.id === f.driver.zeroPoint);
      expect(z?.key).toBe(f.driver.key);
      expect(z?.value).toBe(1);
    });

    it(`${f.retired.key} is retired with every generated key of its (run5 revision §2.5); ${f.retired.estimator} is gone`, () => {
      const left = ALL_ENTRIES.filter((e) => e.key === f.retired.key || e.key.startsWith(`${f.retired.key}.`) || e.key.startsWith(`${f.retired.key}#`)).map((e) => e.key);
      expect(left).toEqual([]);
      expect(f.estimators().map((e) => e.id)).not.toContain(f.retired.estimator);
      for (const e of f.estimators()) expect([...e.reads], e.id).not.toContain(f.retired.estimator);
    });
  });

  describe(`${f.unit}: R84 estimators (the field in the AI stage before the driver, which reads its session value)`, () => {
    it(`${f.field.estimator} holds the field entry; ${f.driver.estimator} the driver entry`, () => {
      expect(estimator(f.field.estimator).entries).toContain(f.field.key);
      expect(estimator(f.driver.estimator).entries).toContain(f.driver.key);
      for (const id of [f.field.estimator, f.driver.estimator]) {
        expect(estimator(id).unit, id).toBe(f.unit);
        expect(estimator(id).isolatedBy.trim().length, id).toBeGreaterThan(0);
      }
    });

    it(`${f.driver.estimator} reads ${f.field.estimator}, its session value (levelReads, R88)`, () => {
      const e = estimator(f.driver.estimator);
      expect(e.reads).toContain(f.field.estimator);
      expect(e.levelReads ?? []).toContain(f.field.estimator);
    });

    it(`chain order: ${f.field.estimator} before ${f.driver.estimator}`, () => {
      const order = chainOrder(f.estimators()).map((e) => e.id);
      expect(order.indexOf(f.field.estimator)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(f.field.estimator)).toBeLessThan(order.indexOf(f.driver.estimator));
    });

    it("parents: the field a track's its population's same key (the population a root); the driver an AI driver's its zero point, a person's driver defaults'", () => {
      expect(estimator(f.field.estimator).parents[f.field.key]).toEqual({ track: { profile: 'track:population', key: f.field.key }, trackPopulation: null });
      expect(estimator(f.driver.estimator).parents[f.driver.key]).toEqual({
        aiDriver: { zeroPoint: f.driver.zeroPoint },
        person: { profile: 'driver:defaults', key: f.driver.key },
        aiPopulation: null,
        driverDefaults: null,
      });
    });
  });

  describe(`${f.unit}: a driver role's noise = the track's field noise × the role's factor, with its sensitivities (R84)`, () => {
    const TRACK = 'track:3';
    const DRIVER = 'driver:ai:1';
    const values: Record<ProfileId, Record<EntryKey, ProfileValue>> = {
      [TRACK]: { [f.field.key]: pv(f.field.declared.value / 2, 0.1 * f.field.declared.value) },
      [DRIVER]: { [f.driver.key]: pv(1.5, 0.1) },
    };
    const read: ReadValue = (p, k) => values[p]?.[k];

    it('the value is field × factor', () => {
      const n = f.noiseOf(read, TRACK, DRIVER);
      expect(n?.value).toBeCloseTo((f.field.declared.value / 2) * 1.5, 12);
    });

    it('its sensitivities: ∂ / ∂ field = the factor, ∂ / ∂ factor = the field, nothing else', () => {
      const n = f.noiseOf(read, TRACK, DRIVER);
      expect(Object.keys(n?.sensitivities ?? {}).sort()).toEqual([ref(DRIVER, f.driver.key), ref(TRACK, f.field.key)].sort());
      expect(n?.sensitivities[ref(TRACK, f.field.key)]).toBeCloseTo(1.5, 12);
      expect(n?.sensitivities[ref(DRIVER, f.driver.key)]).toBeCloseTo(f.field.declared.value / 2, 12);
    });

    it('either value missing: no noise (C3: never a stand-in)', () => {
      expect(f.noiseOf(read, 'track:77', DRIVER)).toBeUndefined();
      expect(f.noiseOf(read, TRACK, 'driver:ai:77')).toBeUndefined();
    });

    it("with a session the field is read at that session (a session value, R88): the read gets the session", () => {
      const session: SessionRef = { sessionUid: 's1' as never, weekendId: 'w1' };
      const seen: (DeepReadonly<SessionRef> | undefined)[] = [];
      const atSession: ReadValue = (p, k, s) => {
        if (p === TRACK && k === f.field.key) seen.push(s);
        return p === TRACK && k === f.field.key && s !== undefined ? pv(f.field.declared.value, 0.1) : read(p, k);
      };
      expect(f.noiseOf(atSession, TRACK, DRIVER, session)?.value).toBeCloseTo(f.field.declared.value * 1.5, 12);
      expect(seen).toContainEqual(session);
    });
  });
}
