// R85's file layer in `pit-loss` (run5 revision §3; user, decision 2 a; glossary "parent"; C62a, C62b, C86): a filed
// track's own value of a file-defaulted entry (the lane losses, the in-lap share) is pulled toward its file value F
// corrected by the track population's learned `<key>.fileCorrection` c, ± `<key>.fileTauBetween` f_b:
// - a factor (the lane losses): the parent F · c, its slope in c F;
// - an added log-odds (the share): the parent expit(logit F + c), its slope in c p(1 − p).
// The file value reaches `estimate` as the track's declared default (its `prior`, as the snapshot resolved it from the
// track file, its source naming the file); a track whose file lacks it (its declared value then none, or an entry's
// `otherwise`, which names no file: ruling Q4 a) takes the population's path.
//
// The fit (math §4.3): each filed track with data, its own data-only value o_t ± se_t, o_t = g(F_t, c) + u_t + e_t with
// u_t ~ N(0, f_b²); c with its prior (the population's value of the correction as resolved, else its declared default)
// fitted by Gauss–Newton at each f_b on a grid even in log f_b (its log-normal prior), c integrated out by Laplace;
// f_b's posterior median and 95 % interval as every τ (`tauValue`); c at that median ± its posterior sd. No filed track
// with data: both their priors (C86).
import { known, type EntryKey, type ProfileId, type ProfileValue, type ValueRef } from '@pitwall/domain';
import type { DeepReadonly, EstimatorCtx, ReadValue } from '@pitwall/engine/readers';
import { entryOf, FILE_LAYER_SUFFIXES } from '../shared/entries/index.ts';
import { tauValue, type TauPrior } from '../shared/estimation/index.ts';
import { gridPosterior } from '../shared/estimation/tau.ts';

const TRACK_POPULATION: ProfileId = 'track:population';

const numberOf = (v: DeepReadonly<ProfileValue> | undefined): number | undefined => (v !== undefined && v.value.known ? v.value.value : undefined);

/**
 * The number a committed file states in `v` (R85, ruling Q4 a): a declared value whose source names its file; `undefined`
 * for any other value (an entry's `otherwise`, the track population's mean over the files, a learned or overridden one).
 * Only such a value takes the file layer: here, learning's file parent and the rediscovery check's file-stated start.
 */
export const fileStatedNumber = (v: DeepReadonly<ProfileValue> | undefined): number | undefined =>
  v !== undefined && v.source.kind === 'declared' && v.source.file !== undefined ? numberOf(v) : undefined;

const logit = (p: number): number => Math.log(p / (1 - p));
const expit = (x: number): number => 1 / (1 + Math.exp(-x));

/** One filed track's file value. */
export type Filed = { file: number };

/** The file layer of one entry, as `estimateTracks` reads it. */
export type FileLayer = {
  correctionKey: EntryKey;
  betweenKey: EntryKey;
  /** The population's values of the correction and the spread. */
  correctionValue: ProfileValue;
  betweenValue: ProfileValue;
  /** The correction's value and its sd; the spread f_b (its median). */
  correction: { value: number; sd: number };
  between: number;
  /** `id`'s file value, `undefined` when its file lacks it. */
  filed(id: ProfileId): Filed | undefined;
  /** The parent's mean of a filed track at correction `c`. */
  mean(f: Filed, c: number): number;
  /** A filed track's value without data (C86): its corrected file value ± √(f_b² + (slope · c.total)²), own f_b. */
  asParent(f: Filed): ProfileValue;
};

/** A declared or resolved number ± spread. */
type Num = { value: number; spread: number };

const declaredOf = (key: EntryKey): Num => {
  const d = entryOf(key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) throw new Error(`pit-loss: ${key} has no declared number`);
  return { value: d.declared.value.value, spread: d.declared.spread };
};

/** The resolved value of `key` on the population in `prior`, else its declared default. */
const priorOf = (prior: ReadValue, key: EntryKey): Num => {
  const v = prior(TRACK_POPULATION, key);
  const x = numberOf(v);
  return v === undefined || x === undefined ? declaredOf(key) : { value: x, spread: v.total };
};

/** A positive value ± spread as a log-normal prior on it. */
const logPrior = (n: Num): TauPrior => ({ logMean: Math.log(n.value), logSd: Math.max(Math.sqrt(Math.log1p((n.spread / n.value) ** 2)), 1e-3) });

type Options = { sensitivities?: Record<ValueRef, number>; noData?: boolean; ctx: EstimatorCtx };

const valueOf = (x: number, total: number, own: number, o: Options): ProfileValue => ({
  value: known(x, 0),
  total,
  own,
  df: 0,
  spreadKind: 'parameter',
  sensitivities: o.sensitivities ?? {},
  source: {
    kind: 'learned',
    sessions: [],
    used: {},
    hyper: o.ctx.hyper,
    against: '',
    gameVersion: null,
    estimatorVersion: 1,
    learnedAt: '',
    ...(o.noData === true && { noData: true as const }),
  },
  stale: false,
});

/** One filed track with data: its file value and its own data-only value ± se. */
type Row = { f: Filed; y: number; se: number };

/** c fitted at one f_b: its posterior mean, variance and the Laplace log marginal of the rows. */
function fitAt(rows: readonly Row[], fb: number, prior: Num, g: (f: Filed, c: number) => number, dg: (f: Filed, c: number) => number): { c: number; v: number; logLik: number } {
  const p2 = prior.spread * prior.spread;
  let c = prior.value;
  let h = 1 / p2;
  for (let it = 0; it < 50; it++) {
    let grad = (prior.value - c) / p2;
    h = 1 / p2;
    for (const r of rows) {
      const w = 1 / (r.se * r.se + fb * fb);
      const j = dg(r.f, c);
      grad += w * j * (r.y - g(r.f, c));
      h += w * j * j;
    }
    const step = grad / h;
    c += step;
    if (Math.abs(step) <= 1e-12 * (1 + Math.abs(c))) break;
  }
  let ll = -0.5 * ((c - prior.value) ** 2 / p2) - 0.5 * Math.log(h * p2);
  for (const r of rows) {
    const s2 = r.se * r.se + fb * fb;
    ll += -0.5 * (Math.log(s2) + (r.y - g(r.f, c)) ** 2 / s2);
  }
  return { c, v: 1 / h, logLik: ll };
}

/**
 * The file layer of `key` (a file-defaulted track entry): the filed tracks (a value of `key` in `prior` on the track
 * that its file states, `fileStatedNumber`), the fit over those with data (`ownOf`: the data-only values in the entry's unit of the tracks named, their
 * level τs pooled over those tracks alone, so a track without a file value never moves the correction).
 */
export function fileLayerOf(
  key: EntryKey,
  withData: readonly ProfileId[],
  ownOf: (ids: readonly ProfileId[]) => ReadonlyMap<ProfileId, { value: number; se: number }>,
  prior: ReadValue,
  ctx: EstimatorCtx,
): FileLayer {
  const correctionKey = `${key}.${FILE_LAYER_SUFFIXES.correction}`;
  const betweenKey = `${key}.${FILE_LAYER_SUFFIXES.between}`;
  const logOdds = entryOf(correctionKey)?.unit === 'logOdds';
  const g = logOdds ? (f: Filed, c: number) => expit(logit(f.file) + c) : (f: Filed, c: number) => f.file * c;
  const dg = logOdds
    ? (f: Filed, c: number) => {
        const p = g(f, c);
        return p * (1 - p);
      }
    : (f: Filed) => f.file;
  const filed = (id: ProfileId): Filed | undefined => {
    if (id === TRACK_POPULATION) return undefined;
    const x = fileStatedNumber(prior(id, key));
    if (x === undefined) return undefined;
    // a share's file value outside (0, 1) has no log-odds: no file parent
    if (logOdds && !(x > 0 && x < 1)) return undefined;
    return { file: x };
  };
  const cPrior = priorOf(prior, correctionKey);
  const fbPrior = priorOf(prior, betweenKey);
  const filedIds = withData.filter((id) => filed(id) !== undefined);
  const own = filedIds.length === 0 ? new Map<ProfileId, { value: number; se: number }>() : ownOf(filedIds);
  const rows: Row[] = [];
  for (const id of filedIds) {
    const f = filed(id) as Filed;
    const o = own.get(id);
    if (o !== undefined && o.se > 0) rows.push({ f, y: o.value, se: o.se });
  }
  let correction: { value: number; sd: number };
  let between: number;
  let correctionValue: ProfileValue;
  let betweenValue: ProfileValue;
  if (rows.length === 0) {
    // no filed track's data: both their priors (C86)
    correction = { value: cPrior.value, sd: cPrior.spread };
    between = fbPrior.value;
    correctionValue = valueOf(cPrior.value, cPrior.spread, cPrior.spread, { ctx, noData: true });
    betweenValue = valueOf(fbPrior.value, fbPrior.spread, fbPrior.spread, { ctx, noData: true });
  } else {
    const post = gridPosterior((lt) => fitAt(rows, Math.exp(lt), cPrior, g, dg).logLik, logPrior(fbPrior), 401);
    between = post.median;
    const fit = fitAt(rows, between, cPrior, g, dg);
    correction = { value: fit.c, sd: Math.sqrt(fit.v) };
    correctionValue = valueOf(fit.c, correction.sd, correction.sd, { ctx });
    betweenValue = tauValue(post, ctx);
  }
  const correctionRef: ValueRef = `${TRACK_POPULATION}|${correctionKey}`;
  return {
    correctionKey,
    betweenKey,
    correctionValue,
    betweenValue,
    correction,
    between,
    filed,
    mean: g,
    asParent: (f) => {
      const slope = dg(f, correction.value);
      return valueOf(g(f, correction.value), Math.hypot(between, slope * correction.sd), between, { ctx, sensitivities: { [correctionRef]: slope }, noData: true });
    },
  };
}
