// usage: node verify-smoke.ts t1.json t2.json — the smoke run's two reports: same rows (deep equal), meta sane.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
type Report = { meta?: { threads: number; foldsRun: number; wallSeconds: number; peakRssMb: number } } & Record<string, unknown>;
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')) as Report) as [Report, Report];
const strip = ({ meta: _meta, ...rest }: Report): Record<string, unknown> => rest;
const fail = (m: string): never => { console.error('SMOKE FAIL: ' + m); process.exit(1); };
const am = a.meta ?? fail('t1 has no meta');
const bm = b.meta ?? fail('t2 has no meta');
if (am.threads !== 1 || bm.threads !== 2) fail(`threads ${am.threads}, ${bm.threads} (want 1, 2)`);
if (am.foldsRun !== 2 || bm.foldsRun !== 2) fail('folds run is not 2');
if (!isDeepStrictEqual(strip(a), strip(b))) fail('rows differ between 1 and 2 threads');
const gb = (m: { peakRssMb: number }): string => (m.peakRssMb / 1024).toFixed(1);
console.log(`rows identical; wall ${am.wallSeconds}s / ${bm.wallSeconds}s; peak RSS ${gb(am)} / ${gb(bm)} GB`);
console.log(`suggested THREADS = ${Math.min(48, Math.floor(110 / Math.max(bm.peakRssMb / 1024 - am.peakRssMb / 1024, 0.5)))} (110 GB / RSS one more thread adds)`);
