// One session's own observations of `wear-factors`' values (race model Plan 2 E12; math §2.2, §3.2, §8.1; R36, R42,
// R44, R46, R49; E12 Q1 (a)), on the level's scale (logs, `levelUnit` dimensionless) with their derivatives in the values
// they read. Every wear observation's variance is the read lap noise over its laps (σ² / n per driver, combined over
// the field's drivers for a field-level value), never the session's own spread; the read values' own spreads go through
// the sensitivities. A car without learned values leaves every field it would enter (R49). A driver role's lap noise is
// `driverWearNoise` (R84: the track's field × the role's factor).
import type { EntryKey, ProfileId, ProfileValue, ValueRef } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { fieldReferences, type LapResidual } from '../shared/field-reference/index.ts';
import { driverWearNoise } from './lap-noise.ts';
import { DRIVER_KEY, FIELD_NOISE_KEY, TYRE_KEY, wearFactorsOf, type CarWear, type Role, type SessionWear } from './wear.ts';

/** Who an observation is of: a driver role's profile (by its stage, the cut), or a tyre or track profile (the field). */
export type Stage = Role | 'field';

/**
 * One session's own value of one profile's entry on the level's scale: `y ± √v` (logs), its degrees of freedom, and
 * per value it read `∂y/∂x` (`dy`, in that value's unit) and `∂v/∂x` (`dv`); a field observation also its laps per
 * compound (`laps`: which compounds' race-to-race swing it carries, D8).
 */
export type SessionObs = {
  profile: ProfileId;
  stage: Stage;
  y: number;
  v: number;
  df: number;
  dy: Record<ValueRef, number>;
  dv: Record<ValueRef, number>;
  laps?: Readonly<Record<number, number>>;
};

export const refOf = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

const numberOf = (v: ProfileValue | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/** A positive learned factor or scatter, or none (R49: a car without learned values leaves the field). */
const positive = (read: ReadValue, profile: ProfileId | null | undefined, key: EntryKey): number | undefined => {
  if (profile === null || profile === undefined) return undefined;
  const x = numberOf(read(profile, key));
  return x !== undefined && x > 0 ? x : undefined;
};

const add = (into: Record<ValueRef, number>, ref: ValueRef, by: number): void => {
  into[ref] = (into[ref] ?? 0) + by;
};

const tyreOf = (s: SessionWear, code: number): ProfileId | null => s.tyres.find(([c]) => c === code)?.[1] ?? null;

// ---------------------------------------------------------------------------------------------------------------------
// The field: the AI field's laps against the factors the value does not hold

/** A driver role's read wear lap noise on the session's track (R84), or none (R49: the car leaves the field). */
const noiseOf = (s: SessionWear, read: ReadValue, driver: ProfileId): { sigma: number; sensitivities: Readonly<Record<ValueRef, number>> } | undefined => {
  if (s.track === null) return undefined;
  const n = driverWearNoise(read, s.track, driver);
  return n === undefined || !(n.value > 0) ? undefined : { sigma: n.value, sensitivities: n.sensitivities };
};

/**
 * The AI field's mean log wear against the game's rate less the read factors `offsets` gives per car (each `log x`
 * subtracted, R44), over the cars `rows` names; its variance Σ n_d σ_d² / N² from each driver's read lap noise.
 */
function fieldObs(s: SessionWear, rows: readonly CarWear[], read: ReadValue, offsets: (row: CarWear) => readonly { ref: ValueRef; x: number }[] | undefined): Omit<SessionObs, 'profile' | 'stage'> | undefined {
  let n = 0;
  let sum = 0;
  let varSum = 0;
  const dy: Record<ValueRef, number> = {};
  const dv: Record<ValueRef, number> = {};
  const laps: Record<number, number> = {};
  for (const row of rows) {
    if (row.role !== 'ai') continue;
    const d = positive(read, row.driver, DRIVER_KEY);
    const noise = noiseOf(s, read, row.driver);
    const more = offsets(row);
    if (d === undefined || noise === undefined || more === undefined) continue;
    const parts = [{ ref: refOf(row.driver, DRIVER_KEY), x: d }, ...more];
    const k = row.x.length;
    let off = 0;
    for (const p of parts) {
      off += Math.log(p.x);
      add(dy, p.ref, -k / p.x);
    }
    for (const x of row.x) sum += x - off;
    n += k;
    laps[row.compound] = (laps[row.compound] ?? 0) + k;
    varSum += k * noise.sigma * noise.sigma;
    // σ² = (field × factor)²: ∂σ²/∂x = 2σ ∂σ/∂x for each of the two values read
    for (const [r, ds] of Object.entries(noise.sensitivities) as [ValueRef, number][]) add(dv, r, 2 * k * noise.sigma * ds);
  }
  if (n === 0) return undefined;
  for (const r of Object.keys(dy) as ValueRef[]) dy[r] = (dy[r] as number) / n;
  for (const r of Object.keys(dv) as ValueRef[]) dv[r] = (dv[r] as number) / (n * n);
  return { y: sum / n, v: varSum / (n * n), df: n - 1, dy, dv, laps };
}

/** The tyre factor of each compound: the AI field on it against the game's rate, the drivers' factors subtracted. */
export function tyreObs(s: SessionWear, read: ReadValue): SessionObs[] {
  const out: SessionObs[] = [];
  for (const [code, profile] of s.tyres) {
    const o = fieldObs(
      s,
      s.cars.filter((c) => c.compound === code),
      read,
      () => [],
    );
    if (o !== undefined) out.push({ profile, stage: 'field', ...o });
  }
  return out;
}

/** The tyre factor of `row`'s compound as an offset, or none. */
const tyreOffset = (s: SessionWear, read: ReadValue, row: CarWear): { ref: ValueRef; x: number } | undefined => {
  const profile = tyreOf(s, row.compound);
  const x = positive(read, profile, TYRE_KEY);
  return profile === null || x === undefined ? undefined : { ref: refOf(profile, TYRE_KEY), x };
};

/** The track's overall correction: the AI field on every slick against the tyre factor of its compound, the drivers' factors subtracted. */
export function overallObs(s: SessionWear, read: ReadValue): SessionObs[] {
  if (s.track === null) return [];
  const o = fieldObs(s, s.cars, read, (row) => {
    const f = tyreOffset(s, read, row);
    return f === undefined ? undefined : [f];
  });
  return o === undefined ? [] : [{ profile: s.track, stage: 'field', ...o }];
}

/** The track's correction of compound `code` (the field's wear level): the AI field on it against the tyre factor, the drivers' factors subtracted. */
export const compoundObs =
  (code: number) =>
  (s: SessionWear, read: ReadValue): SessionObs[] => {
    if (s.track === null) return [];
    const o = fieldObs(
      s,
      s.cars.filter((c) => c.compound === code),
      read,
      (row) => {
        const f = tyreOffset(s, read, row);
        return f === undefined ? undefined : [f];
      },
    );
    return o === undefined ? [] : [{ profile: s.track, stage: 'field', ...o }];
  };

// ---------------------------------------------------------------------------------------------------------------------
// The driver: its laps against the leave-one-out field of its session and compound (R36, R42, R46)

/** A car's laps with its full learned prediction (`wearFactorsOf`: the one formula) and lap noise; none without them (R49). */
type Full = { row: CarWear; logPred: number; driverValue: number; sigma: number; driverRef: ValueRef; noiseSens: Readonly<Record<ValueRef, number>> };

const fullOf = (s: SessionWear, read: ReadValue, row: CarWear): Full | undefined => {
  const f = wearFactorsOf(row.compound, read, { track: s.track, tyre: tyreOf(s, row.compound), driver: row.driver });
  const noise = noiseOf(s, read, row.driver);
  if (f === undefined || noise === undefined || !(f.tyre > 0 && f.track > 0 && f.driver > 0)) return undefined;
  return { row, logPred: Math.log(f.tyre) + Math.log(f.track) + Math.log(f.driver), driverValue: f.driver, sigma: noise.sigma, driverRef: refOf(row.driver, DRIVER_KEY), noiseSens: noise.sensitivities };
};

/** Adds `by` × ∂σ/∂x of each value `f`'s noise read into `dv` (σ = field × factor, R84). */
const addNoise = (dv: Record<ValueRef, number>, f: Full, by: number): void => {
  for (const [r, ds] of Object.entries(f.noiseSens) as [ValueRef, number][]) add(dv, r, by * ds);
};

/**
 * Each driver role's factor in the session (R36: from wear data): per compound its laps' residuals against their full
 * learned prediction less the field reference (`fieldReference`, the whole session: the other cars' full residuals on
 * that compound, AI-driven only for an AI driver, R46), plus its learned factor; its variance from the read lap noise of
 * its own laps and of the reference's.
 */
export function driverObs(s: SessionWear, read: ReadValue): SessionObs[] {
  const full = s.cars.map((row) => fullOf(s, read, row)).filter((f): f is Full => f !== undefined);
  const out: SessionObs[] = [];
  const own = new Map<string, Full[]>();
  for (const f of full) {
    const k = `${f.row.role}|${f.row.driver}`;
    const list = own.get(k);
    if (list === undefined) own.set(k, [f]);
    else list.push(f);
  }
  // one pool and one batched field reference per compound and stage (AI-driven only, or every role), shared by its
  // drivers: `fieldReferences` once per pass (C43), its arrays aligned with the pool's laps, each row's laps at `start`
  const pools = new Map<string, { pool: Full[]; start: Map<Full, number>; refMs: Float64Array; n: Int32Array; total: number }>();
  const poolOf = (compound: number, aiOnly: boolean) => {
    const k = `${compound}|${aiOnly}`;
    let p = pools.get(k);
    if (p === undefined) {
      const pool = full.filter((f) => f.row.compound === compound && (!aiOnly || f.row.role === 'ai'));
      const start = new Map<Full, number>();
      const residuals: LapResidual[] = [];
      for (const f of pool) {
        start.set(f, residuals.length);
        const ai = f.row.role === 'ai';
        const car = f.row.slot as LapResidual['car'];
        for (let i = 0; i < f.row.x.length; i++) {
          residuals.push({ car, lap: f.row.laps[i] as number, startAt: f.row.startAt[i] as LapResidual['startAt'], residualMs: (f.row.x[i] as number) - f.logPred, clean: true, ai, warmup: false });
        }
      }
      const refs = fieldReferences(residuals, Number.POSITIVE_INFINITY, { aiOnly });
      p = { pool, start, refMs: refs.refMs, n: refs.n, total: residuals.length };
      pools.set(k, p);
    }
    return p;
  };
  for (const [, mine] of own) {
    const first = mine[0] as Full;
    const role = first.row.role;
    const aiOnly = role === 'ai';
    let n = 0;
    let sum = 0;
    const byCompound: { n: number; others: readonly Full[]; total: number }[] = [];
    for (const m of mine) {
      const p = poolOf(m.row.compound, aiOnly);
      const at = p.start.get(m);
      // a row outside its own pool (a person's laps against the AI-only pool) is not among the reference's laps
      if (at === undefined) continue;
      const others = p.pool.filter((f) => f.row.slot !== m.row.slot);
      let total = 0;
      for (const f of others) total += f.row.x.length;
      let k = 0;
      for (let i = 0; i < m.row.x.length; i++) {
        if ((p.n[at + i] as number) <= 0) continue;
        sum += (m.row.x[i] as number) - m.logPred - (p.refMs[at + i] as number);
        k += 1;
      }
      if (k === 0 || total === 0) continue;
      n += k;
      byCompound.push({ n: k, total, others });
    }
    if (n === 0) continue;
    const dy: Record<ValueRef, number> = {};
    const dv: Record<ValueRef, number> = {};
    let v = (first.sigma * first.sigma) / n;
    addNoise(dv, first, (2 * first.sigma) / n);
    for (const g of byCompound) {
      const share = g.n / n;
      for (const o of g.others) {
        const k = o.row.x.length;
        // the reference's mean holds −log D_o for each of the other car's laps (R44: its full learned prediction)
        add(dy, o.driverRef, (share * k) / g.total / o.driverValue);
        v += (share * share * k * o.sigma * o.sigma) / (g.total * g.total);
        addNoise(dv, o, (share * share * 2 * k * o.sigma) / (g.total * g.total));
      }
    }
    out.push({ profile: first.row.driver, stage: role, y: Math.log(first.driverValue) + sum / n, v, df: n - 1, dy, dv });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The lap noise (E12 Q1 (a)): one lap's log wear around its own session's centre for that driver and compound

/** ψ, the digamma function (recurrence to x ≥ 6, then its asymptotic series). */
const digamma = (x: number): number => {
  let r = 0;
  let z = x;
  while (z < 6) {
    r -= 1 / z;
    z += 1;
  }
  const z2 = 1 / (z * z);
  return r + Math.log(z) - 0.5 / z - z2 * (1 / 12 - z2 * (1 / 120 - z2 / 252));
};

/** ψ′, the trigamma function (recurrence to x ≥ 6, then its asymptotic series). */
const trigamma = (x: number): number => {
  let r = 0;
  let z = x;
  while (z < 6) {
    r += 1 / (z * z);
    z += 1;
  }
  const z2 = 1 / (z * z);
  return r + 1 / z + z2 / 2 + (z2 / z) * (1 / 6 - z2 * (1 / 30 - z2 / 42));
};

/**
 * Each driver role's lap noise in the session: the pooled scatter of its laps' log wear around the centre of each
 * compound it ran (df = laps − compounds; one lap per compound gives none). On the log scale the sample variance's own
 * moments at the normal: log s + ½ (log(df / 2) − ψ(df / 2)) (unbiased for log σ), its variance ψ′(df / 2) / 4. `n`:
 * its laps (the field's weight).
 */
function roleNoise(s: SessionWear): { profile: ProfileId; stage: Role; y: number; v: number; df: number; n: number }[] {
  const by = new Map<string, { profile: ProfileId; role: Role; ss: number; df: number; n: number }>();
  for (const row of s.cars) {
    const k = `${row.role}|${row.driver}`;
    const acc = by.get(k) ?? { profile: row.driver, role: row.role, ss: 0, df: 0, n: 0 };
    const mean = row.x.reduce((a, x) => a + x, 0) / row.x.length;
    for (const x of row.x) acc.ss += (x - mean) ** 2;
    acc.df += row.x.length - 1;
    acc.n += row.x.length;
    by.set(k, acc);
  }
  const out: { profile: ProfileId; stage: Role; y: number; v: number; df: number; n: number }[] = [];
  for (const acc of by.values()) {
    if (acc.df <= 0 || !(acc.ss > 0)) continue;
    const half = acc.df / 2;
    out.push({ profile: acc.profile, stage: acc.role, y: 0.5 * Math.log(acc.ss / acc.df) + 0.5 * (Math.log(half) - digamma(half)), v: trigamma(half) / 4, df: acc.df, n: acc.n });
  }
  return out;
}

/**
 * D8: the field's wear against the game's rate on each slick compound in the session (the track's), reading nothing:
 * the mean log wear of the AI laps on it, `y ± √v` with `v` the laps' own scatter around each car's centre over their
 * count (pooled; a compound with no such scatter gives none). Its race-to-race scatter is what `field-swing` learns.
 */
export function swingObs(s: SessionWear): { compound: number; y: number; v: number }[] {
  if (s.track === null) return [];
  const by = new Map<number, { n: number; sum: number; ss: number; df: number }>();
  for (const row of s.cars) {
    if (row.role !== 'ai' || row.x.length === 0) continue;
    const acc = by.get(row.compound) ?? { n: 0, sum: 0, ss: 0, df: 0 };
    const mean = row.x.reduce((a, x) => a + x, 0) / row.x.length;
    for (const x of row.x) acc.ss += (x - mean) ** 2;
    acc.sum += mean * row.x.length;
    acc.n += row.x.length;
    acc.df += row.x.length - 1;
    by.set(row.compound, acc);
  }
  const out: { compound: number; y: number; v: number }[] = [];
  for (const [compound, acc] of [...by].sort((a, b) => a[0] - b[0])) {
    if (acc.df <= 0 || !(acc.ss > 0)) continue;
    out.push({ compound, y: acc.sum / acc.n, v: acc.ss / acc.df / acc.n });
  }
  return out;
}

/**
 * R84: the field's lap noise in the session (the track's): the AI roles' log scatters (`roleNoise`) pooled as their
 * lap-count-weighted mean, Σ n_r y_r / N ± √(Σ n_r² v_r) / N; a person's never enter. It reads nothing.
 */
export function fieldNoiseObs(s: SessionWear): SessionObs[] {
  if (s.track === null) return [];
  let n = 0;
  let sum = 0;
  let v = 0;
  let df = 0;
  for (const o of roleNoise(s)) {
    if (o.stage !== 'ai') continue;
    n += o.n;
    sum += o.n * o.y;
    v += o.n * o.n * o.v;
    df += o.df;
  }
  return n === 0 ? [] : [{ profile: s.track, stage: 'field', y: sum / n, v: v / (n * n), df, dy: {}, dv: {} }];
}

/**
 * R84: each driver role's lap-noise factor in the session: its log scatter (`roleNoise`) less the log of the track's
 * field noise read at the session (its session value, R88), ∂y/∂F = −1/F.
 */
export function driverNoiseObs(s: SessionWear, read: ReadValue): SessionObs[] {
  if (s.track === null) return [];
  const field = numberOf(read(s.track, FIELD_NOISE_KEY, s.ref));
  if (field === undefined || !(field > 0)) return [];
  const ref = refOf(s.track, FIELD_NOISE_KEY);
  return roleNoise(s).map((o) => ({ profile: o.profile, stage: o.stage, y: o.y - Math.log(field), v: o.v, df: o.df, dy: { [ref]: -1 / field }, dv: {} }));
}
