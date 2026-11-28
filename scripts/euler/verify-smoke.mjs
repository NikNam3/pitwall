// usage: node verify-smoke.mjs t1.json t2.json — the smoke run's two reports: same rows (deep equal), meta sane.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')));
const strip = ({ meta, ...rest }) => rest;
const fail = (m) => { console.error('SMOKE FAIL: ' + m); process.exit(1); };
if (!a.meta || !b.meta) fail('a report has no meta');
if (a.meta.threads !== 1 || b.meta.threads !== 2) fail(`threads ${a.meta.threads}, ${b.meta.threads} (want 1, 2)`);
if (a.meta.foldsRun !== 2 || b.meta.foldsRun !== 2) fail('folds run is not 2');
if (!isDeepStrictEqual(strip(a), strip(b))) fail('rows differ between 1 and 2 threads');
const gb = (r) => (r.meta.peakRssMb / 1024).toFixed(1);
console.log(`rows identical; wall ${a.meta.wallSeconds}s / ${b.meta.wallSeconds}s; peak RSS ${gb(a)} / ${gb(b)} GB`);
console.log(`suggested THREADS = ${Math.min(48, Math.floor(110 / Math.max(b.meta.peakRssMb / 1024 - a.meta.peakRssMb / 1024, 0.5)))} (110 GB / RSS one more thread adds)`);
