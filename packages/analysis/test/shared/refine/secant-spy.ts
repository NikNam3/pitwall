// The one §8.1 secant helper (`src/shared/refine/secant.ts`, simulator switch Task X) watched while an estimate runs
// (simulator switch IM): a test file mocks the helper's module with `spiedSecant`, so every `secantOf` call of the code
// under test is recorded (the function of the read's shift, the read's value, its own spread, its key) and still answers
// as the helper does. `expectSecants` then checks each sensitivity a value names against math §8.1's secant, computed
// here from the recorded function at the test's own points (`./secant.ts`): central with a step of the read's own
// spread, one-sided at its declared range's edge, shrunk where both sides leave it. A site whose read is fitted inside
// the same estimate (a population value it pulls toward) or held partially fixed (the other fitted values) has no
// outside handle; its secant is still the helper's, of the read's own spread.
//
// Use, in the test file (vi.mock is hoisted; the factory imports this module itself):
//
//   vi.mock('../../src/shared/refine/secant.ts', async (original) => (await import('../shared/refine/secant-spy.ts')).spiedSecant(await original()));
import type { DrawScale, EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { DeepReadonly, ProfileValues, ReadValue } from '@pitwall/engine/readers';
import { expect } from 'vitest';
import { onResult, rangeOf, riseOn, secantPoints } from './secant.ts';

/**
 * One recorded `secantOf` call: the result as a function of the read's shift, the read's value, own spread and key, the
 * result at the read's own value where the caller gave it (`f0`) and the result's scale (R96; absent: linear).
 */
export type SecantCall = { f: (shift: number) => number; x: number; own: number; key: EntryKey | undefined; f0?: number; scale?: DrawScale };

/** Every call since the last `resetSecants`. */
export const SECANT_CALLS: SecantCall[] = [];

export const resetSecants = (): void => {
  SECANT_CALLS.length = 0;
};

type SecantModule = { secantOf: (f: (shift: number) => number, x: number, own: number, key: EntryKey | undefined, f0?: number, scale?: DrawScale) => number };

/** The helper's module with `secantOf` recording each call (`SECANT_CALLS`), answering as the helper does. */
export const spiedSecant = <M extends SecantModule>(m: M): M => ({
  ...m,
  secantOf: (f: (shift: number) => number, x: number, own: number, key: EntryKey | undefined, f0?: number, scale?: DrawScale): number => {
    SECANT_CALLS.push({ f, x, own, key, ...(f0 !== undefined && { f0 }), ...(scale !== undefined && { scale }) });
    return m.secantOf(f, x, own, key, f0, scale);
  },
});

/** A read value: its key, its number and its own spread (the secant's step). */
export type Read = { key: EntryKey; x: number; own: number };

const splitRef = (ref: ValueRef): [ProfileId, EntryKey] => [ref.slice(0, ref.indexOf('|')), ref.slice(ref.indexOf('|') + 1)];

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** Which read values a case takes at the estimate's fitted value (`readOf`); by default every one the estimate wrote. */
export type Fitted = (ref: ValueRef) => boolean;

const everyWritten: Fitted = () => true;

/**
 * The read value a sensitivity names: the estimate's own value of it where the estimate wrote one and `fitted` takes it
 * (a population value the profiles pull toward), else `read`'s.
 */
export function readOf(ref: ValueRef, out: ProfileValues, read: ReadValue, fitted: Fitted = everyWritten): Read | undefined {
  const [profile, key] = splitRef(ref);
  const v = (fitted(ref) ? out[profile]?.[key] : undefined) ?? read(profile, key);
  const x = numberOf(v);
  return v === undefined || x === undefined ? undefined : { key, x, own: v.own };
}

/**
 * Math §8.1's secant of `f` over the read's points (the test's own rule), its numerator and its points; on the result's
 * `scale` (R96: a log-scale result's on the log at v̂ = `f0`, else `f(0)`; a share's on the logit; absent: linear).
 */
export function secantAt(f: (shift: number) => number, r: Read, on: { scale?: DrawScale; f0?: number } = {}): { secant: number; rise: number; scale: number; points: [number, number] } {
  const [from, to] = secantPoints(r.x, r.own, r.key);
  const lo = f(from);
  const hi = f(to);
  const rise = on.scale === undefined || on.scale === 'linear' ? hi - lo : riseOn(on.scale, lo, hi, on.f0 ?? f(0));
  return { secant: rise / (to - from), rise, scale: Math.max(1, Math.abs(lo), Math.abs(hi), Math.abs(rise)), points: [from, to] };
}

/**
 * `got` (a value's sensitivity to `r`) is math §8.1's secant over `r`'s own spread within its declared range: of a
 * recorded call at that read (its key and value) with that own spread, the function evaluated at the test's points; on
 * the scale the result's entry gives (`result`, R93's rule, R96; LG Q2 a), else on the scale the call names.
 */
export function expectSecant(got: number, r: Read, label: string, result?: { key: EntryKey; value: number }): void {
  const calls = SECANT_CALLS.filter((c) => c.key === r.key && c.x === r.x);
  expect(calls.length, `${label}: a secant of the one helper at ${r.key} = ${r.x}`).toBeGreaterThan(0);
  for (const c of calls) expect(c.own, `${label}: the step is the read's own spread`).toBe(r.own);
  const scale = result === undefined ? undefined : onResult(result.key, result.value).scale;
  const tried = calls.map((c) => secantAt(c.f, r, scale === undefined ? c : { ...c, scale }));
  const match = tried.some((t) => Math.abs(got * (t.points[1] - t.points[0]) - t.rise) <= 1e-9 * t.scale);
  expect(match, `${label}: ${got} against the secants ${tried.map((t) => t.secant).join(', ')}`).toBe(true);
}

/**
 * Every sensitivity of every value of `profiles` in `out` that rests on data (no `noData` flag) checked by `expectSecant`;
 * the number checked. `fitted`: which reads are taken at the estimate's fitted value (`readOf`).
 */
export function expectSecants(out: ProfileValues, read: ReadValue, profiles: readonly ProfileId[], keys: readonly EntryKey[], fitted: Fitted = everyWritten): number {
  let checked = 0;
  for (const p of profiles) {
    for (const k of keys) {
      const v = out[p]?.[k];
      if (v === undefined || v.source.kind !== 'learned' || v.source.noData === true) continue;
      for (const [ref, s] of Object.entries(v.sensitivities) as [ValueRef, number][]) {
        const r = readOf(ref, out, read, fitted);
        expect(r, `${p} ${k}: the read ${ref}`).toBeDefined();
        expectSecant(s, r as Read, `${p} ${k} ← ${ref}`, v.value.known ? { key: k, value: v.value.value } : undefined);
        checked += 1;
      }
    }
  }
  return checked;
}

/**
 * `r` with its own spread past its declared range's nearer edge (1.5 × the distance), so its secant is one-sided (or,
 * where the other side leaves it too, shrunk); `undefined` for a read with no finite edge or at one.
 */
export function pastEdge(r: Read): Read | undefined {
  const range = rangeOf(r.key);
  const [lo, hi] = range;
  const d = Math.min(r.x - lo, hi - r.x);
  if (!(d > 0) || !Number.isFinite(d)) return undefined;
  return { ...r, own: 1.5 * d };
}

/** A value of `out` that names a read value with a finite range edge, and that read with its own spread past the edge. */
export type EdgeRead = { profile: ProfileId; key: EntryKey; ref: ValueRef; holder: ProfileId; readKey: EntryKey; edge: Read };

/**
 * The first sensitivity of a value of `out` (of `keys`) to a value `read` gives and the estimate does not fit, whose
 * range has a finite edge within reach (`pastEdge`); `undefined` where none.
 */
export function edgeReadOf(out: ProfileValues, read: ReadValue, keys: readonly EntryKey[]): EdgeRead | undefined {
  for (const [profile, byKey] of Object.entries(out)) {
    for (const key of keys) {
      for (const ref of Object.keys(byKey[key]?.sensitivities ?? {}) as ValueRef[]) {
        const [holder, readKey] = splitRef(ref);
        if (out[holder]?.[readKey] !== undefined) continue;
        const r = readOf(ref, out, read);
        const edge = r === undefined ? undefined : pastEdge(r);
        if (edge !== undefined) return { profile, key, ref, holder, readKey, edge };
      }
    }
  }
  return undefined;
}

/** `values` with the read of `e` at its own spread past the edge. */
export const movedPastEdge = (values: ProfileValues, e: EdgeRead): ProfileValues => {
  const v = values[e.holder]?.[e.readKey];
  if (v === undefined) throw new Error(`no value ${e.ref} in the values`);
  return { ...values, [e.holder]: { ...values[e.holder], [e.readKey]: withOwn(v, e.edge.own) } };
};

/**
 * In `out` (estimated with the read past its edge), the value's sensitivity to it is the one-sided (or shrunk) §8.1
 * secant: of the recorded calls at that read (its key and value) with the moved own spread (other profiles may read the
 * same key at the same value with their own, unmoved spread), at least one, the secant matched among them.
 */
export function expectEdgeSecant(out: ProfileValues, e: EdgeRead): void {
  expect(oneSided(e.edge), `${e.ref}: its points one-sided`).toBe(true);
  const got = out[e.profile]?.[e.key]?.sensitivities[e.ref];
  expect(got, `${e.profile} ${e.key} ← ${e.ref}`).toBeDefined();
  const label = `${e.profile} ${e.key} ← ${e.ref} (past its edge)`;
  const calls = SECANT_CALLS.filter((c) => c.key === e.edge.key && c.x === e.edge.x && c.own === e.edge.own);
  expect(calls.length, `${label}: a secant of the one helper at ${e.edge.key} = ${e.edge.x} over the moved spread ${e.edge.own}`).toBeGreaterThan(0);
  const v = out[e.profile]?.[e.key];
  const scale = v !== undefined && v.value.known ? onResult(e.key, v.value.value).scale : undefined;
  const tried = calls.map((c) => secantAt(c.f, e.edge, scale === undefined ? c : { ...c, scale }));
  const match = tried.some((t) => Math.abs((got as number) * (t.points[1] - t.points[0]) - t.rise) <= 1e-9 * t.scale);
  expect(match, `${label}: ${got} against the secants ${tried.map((t) => t.secant).join(', ')}`).toBe(true);
}

/** `v` with own spread `own` (its total at least that). */
export const withOwn = (v: DeepReadonly<ProfileValue>, own: number): ProfileValue => ({ ...(v as ProfileValue), own, total: Math.max(v.total, own) });

/** The test's points of `r` are one-sided or shrunk (one of them the read's own value). */
export const oneSided = (r: Read): boolean => secantPoints(r.x, r.own, r.key).includes(0);
