// Small dense linear algebra the estimation families share: zero matrices and the inverse of a symmetric positive
// definite matrix (Gauss–Jordan with partial pivoting). Pure (C2).

export const zeros = (n: number): number[] => new Array<number>(n).fill(0);

export const zeroMatrix = (n: number): number[][] => {
  const m: number[][] = new Array<number[]>(n);
  for (let i = 0; i < n; i++) m[i] = zeros(n);
  return m;
};

/** The inverse of a square, non-singular matrix; a singular one is a bug: throws. The result is symmetrised. */
export const invertSymmetric = (m: readonly (readonly number[])[]): number[][] => {
  const inv = invert(m);
  const n = inv.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const s = (((inv[i] as number[])[j] as number) + ((inv[j] as number[])[i] as number)) / 2;
      (inv[i] as number[])[j] = s;
      (inv[j] as number[])[i] = s;
    }
  }
  return inv;
};

/** The inverse of a square, non-singular matrix (Gauss–Jordan with partial pivoting); a singular one is a bug: throws. */
export const invert = (m: readonly (readonly number[])[]): number[][] => {
  const n = m.length;
  const a = m.map((row) => [...row]);
  const inv = zeroMatrix(n);
  for (let i = 0; i < n; i++) (inv[i] as number[])[i] = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs((a[r] as number[])[col] as number) > Math.abs((a[pivot] as number[])[col] as number)) pivot = r;
    }
    const pv = (a[pivot] as number[])[col] as number;
    if (!Number.isFinite(pv) || pv === 0) throw new Error('estimation: singular matrix');
    if (pivot !== col) {
      [a[col], a[pivot]] = [a[pivot] as number[], a[col] as number[]];
      [inv[col], inv[pivot]] = [inv[pivot] as number[], inv[col] as number[]];
    }
    const arow = a[col] as number[];
    const irow = inv[col] as number[];
    for (let j = 0; j < n; j++) {
      arow[j] = (arow[j] as number) / pv;
      irow[j] = (irow[j] as number) / pv;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const ar = a[r] as number[];
      const ir = inv[r] as number[];
      const f = ar[col] as number;
      if (f === 0) continue;
      for (let j = 0; j < n; j++) {
        ar[j] = (ar[j] as number) - f * (arow[j] as number);
        ir[j] = (ir[j] as number) - f * (irow[j] as number);
      }
    }
  }
  return inv;
};

/** `m · v`. */
export const multiply = (m: readonly (readonly number[])[], v: readonly number[]): number[] =>
  m.map((row) => row.reduce((s, x, j) => s + x * (v[j] as number), 0));

/** Two lists of plain records equal field by field (`===` on numbers and strings, arrays element-wise). */
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return (
      ka.length === kb.length &&
      ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
    );
  }
  return false;
};

/** `a` without its last `b.length` entries; throws unless those equal `b` (a leave-one-out of entries never combined). */
export const dropTail = <T>(a: readonly T[], b: readonly T[]): T[] => {
  if (b.length > a.length) throw new Error('estimation: subtracting more than the statistic holds');
  const start = a.length - b.length;
  for (let i = 0; i < b.length; i++) {
    if (!sameValue(a[start + i], b[i])) throw new Error('estimation: subtracting entries the statistic does not end with');
  }
  return a.slice(0, start);
};
