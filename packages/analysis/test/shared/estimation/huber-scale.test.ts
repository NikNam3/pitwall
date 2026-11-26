// HUBER1 (C43): Huber's proposal-2 robust spread has one owner, `shared/estimation/huber-scale.ts`; `pit-stop` (σ_stop)
// and `pit-loss` (share noise) call it. Its results equal, to the bit, the copies the two units held before the move
// (frozen below as the reference), on samples like their test data; and no unit under `packages/analysis/src` but
// `shared/estimation` defines `erf` or a proposal-2 spread of its own (a source scan, like the owners guard).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { erf, HUBER_PROPOSAL_2, huberSpread } from '../../../src/shared/estimation/huber-scale.ts';
import { seeded } from './support.ts';

// ---------------------------------------------------------------------------------------------------------------------
// The reference: the units' code as it stood before the move (`pit-stop/estimators.ts`, `pit-loss/estimators.ts`; the two
// copies were the same), frozen here so the shared helper is checked against it to the bit.

const REF_K = 1.345;
const REF_MAD_SD = 1.482602218505602;

function refErf(x: number): number {
  let sum = x;
  let term = x;
  for (let n = 1; n < 200; n++) {
    term *= (-x * x) / n;
    const add = term / (2 * n + 1);
    sum += add;
    if (Math.abs(add) < 1e-17) break;
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
}

const REF_SCALE = (() => {
  const k = REF_K;
  const phi = Math.exp(-0.5 * k * k) / Math.sqrt(2 * Math.PI);
  const cdf = 0.5 * (1 + refErf(k / Math.SQRT2));
  const inside = 2 * cdf - 1;
  const tail = 2 * (1 - cdf);
  const m2 = inside - 2 * k * phi;
  const m4 = 3 * inside - 2 * phi * (k ** 3 + 3 * k);
  const beta = m2 + k * k * tail;
  const chi2 = m4 + k ** 4 * tail - beta * beta;
  return { beta, variance: chi2 / (2 * m2) ** 2 };
})();

const refMedian = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? (s[(n - 1) / 2] as number) : ((s[n / 2 - 1] as number) + (s[n / 2] as number)) / 2;
};

function refSpread(xs: readonly number[]): number {
  const n = xs.length;
  if (n < 2) return 0;
  let centre = refMedian(xs);
  let scale = REF_MAD_SD * refMedian(xs.map((x) => Math.abs(x - centre)));
  if (!(scale > 0)) return 0;
  for (let it = 0; it < 200; it++) {
    const c = REF_K * scale;
    let sw = 0;
    let swx = 0;
    let ss = 0;
    for (const x of xs) {
      const r = x - centre;
      const a = Math.abs(r);
      const w = a <= c ? 1 : c / a;
      sw += w;
      swx += w * x;
      ss += Math.min(r * r, c * c);
    }
    const nextCentre = swx / sw;
    const nextScale = Math.sqrt(ss / ((n - 1) * REF_SCALE.beta));
    const moved = Math.abs(nextCentre - centre) + Math.abs(nextScale - scale);
    centre = nextCentre;
    scale = nextScale;
    if (moved <= 1e-12 * (1 + Math.abs(centre))) break;
  }
  return scale;
}

// ---------------------------------------------------------------------------------------------------------------------
// Samples like the units' test data: routine stops (ms) with and without a slow one, in-lap shares, seeded draws.

/** Routine stationary times in ms around 2.4 s, one slow stop among them. */
const STOPS_MS = [2410, 2380, 2450, 2395, 2430, 2405, 3900, 2420];
/** Clean lane losses in ms around 16.5 s. */
const LANE_MS = [16_200, 16_250, 16_300, 16_350, 16_400, 16_450, 16_500, 16_500, 16_550, 16_600];
/** In-lap shares of the lane loss, one odd one. */
const SHARES = [0.61, 0.6, 0.63, 0.62, 0.59, 0.61, 0.75];

/** `n` seeded normal draws around `mean` with sd `sd`. */
const draws = (seed: number, n: number, mean: number, sd: number): number[] => {
  const rng = seeded(seed);
  return Array.from({ length: n }, () => mean + sd * rng.gauss());
};

const SAMPLES: ReadonlyArray<readonly [string, readonly number[]]> = [
  ['two stops', [2400, 2450]],
  ['routine stops with a slow one', STOPS_MS],
  ['clean lane losses', LANE_MS],
  ['in-lap shares', SHARES],
  ['shares of one condition rescaled', SHARES.map((s) => s / (1 + 1e-6))],
  ['seeded stops, σ 120 ms', draws(11, 12, 2400, 120)],
  ['seeded shares, σ 0.02', draws(23, 9, 0.6, 0.02)],
  ['seeded, 40 values', draws(37, 40, 16_500, 300)],
];

describe('huberSpread (HUBER1, C43)', () => {
  it('erf equals the units’ series to the bit', () => {
    for (const x of [-2, -0.5, 0, 0.3, 1.345 / Math.SQRT2, 1, 2.5]) expect(Object.is(erf(x), refErf(x))).toBe(true);
  });

  it('the constants at the normal equal the units’ to the bit', () => {
    expect(HUBER_PROPOSAL_2.k).toBe(REF_K);
    expect(Object.is(HUBER_PROPOSAL_2.beta, REF_SCALE.beta)).toBe(true);
    expect(Object.is(HUBER_PROPOSAL_2.variance, REF_SCALE.variance)).toBe(true);
  });

  it.each(SAMPLES)('the spread of %s equals the units’ to the bit', (_name, xs) => {
    const expected = refSpread(xs);
    expect(expected).toBeGreaterThan(0);
    expect(Object.is(huberSpread(xs), expected)).toBe(true);
  });

  it('is 0 with fewer than two values or no spread', () => {
    expect(huberSpread([])).toBe(0);
    expect(huberSpread([2400])).toBe(0);
    expect(huberSpread([2400, 2400, 2400])).toBe(0);
  });

  it('leaves its input unchanged', () => {
    const xs = [...STOPS_MS];
    huberSpread(xs);
    expect(xs).toEqual(STOPS_MS);
  });

  it('recovers a planted σ from normal draws, and a gross outlier moves it little', () => {
    const xs = draws(101, 400, 2400, 120);
    expect(Math.abs(huberSpread(xs) / 120 - 1)).toBeLessThan(0.1);
    const withOutlier = [...xs, 60_000];
    expect(Math.abs(huberSpread(withOutlier) / huberSpread(xs) - 1)).toBeLessThan(0.05);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The guard: no unit defines `erf` or a proposal-2 spread of its own.

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const ANALYSIS_SRC = join(ROOT, 'packages', 'analysis', 'src');
const OWNER = join(ANALYSIS_SRC, 'shared', 'estimation');

/** `text` without its comments (line and block), so a doc comment naming the rule is no definition of it. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') ? [path] : [];
  });

/** A definition of `erf` (function or binding). */
const DEFINES_ERF = /\bfunction\s+erf\s*\(|\b(?:const|let|var)\s+erf\s*=/;
/** Proposal 2's clipped square, min(r², c²), the sum its scale equation takes. */
const CLIPPED_SQUARE = /\bMath\.min\(\s*(\w+)\s*\*\s*\1\s*,\s*(\w+)\s*\*\s*\2\s*\)|\bMath\.min\(\s*(\w+)\s*\*\*\s*2\s*,\s*(\w+)\s*\*\*\s*2\s*\)/;
/** Its constants at the normal under the units' former names. */
const PROPOSAL_2_CONSTANTS = /\b(?:const|let|var)\s+(?:HUBER_SCALE|HUBER_BETA)\b/;

describe('one owner of Huber’s proposal 2 (HUBER1, C43)', () => {
  const files = sourceFiles(ANALYSIS_SRC).filter((f) => !f.startsWith(OWNER + '/'));

  it('scans the analysis units', () => {
    expect(files.some((f) => f.includes(`${join('pit-stop', 'estimators.ts')}`))).toBe(true);
    expect(files.some((f) => f.includes(`${join('pit-loss', 'estimators.ts')}`))).toBe(true);
  });

  it('no unit but shared/estimation defines erf', () => {
    const offenders = files.filter((f) => DEFINES_ERF.test(codeOf(readFileSync(f, 'utf8')))).map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('no unit but shared/estimation defines a proposal-2 spread', () => {
    const offenders = files
      .filter((f) => {
        const code = codeOf(readFileSync(f, 'utf8'));
        return CLIPPED_SQUARE.test(code) || PROPOSAL_2_CONSTANTS.test(code);
      })
      .map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('the owner defines both', () => {
    const code = codeOf(readFileSync(join(OWNER, 'huber-scale.ts'), 'utf8'));
    expect(code).toMatch(/\berf\b/);
    expect(code).toMatch(/\bhuberSpread\b/);
  });
});
