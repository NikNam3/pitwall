// usage: node score-summary.ts <dir> — checks and sums up `score.sbatch`'s reports (<dir>/main/*.json, <dir>/switch/*.json):
// exit 1 when a race has no switch report, cases on main but none on the switch, or no
// coverage (the drawn races did not run); fewer cases than main is a note (the numbers are not over the same cases). Prints, per
// race and forecast (lap time in ms, position in places; `wear` basis), AI and human: cases, mean absolute error and bias,
// main's beside the switch's, then the coverage of the 50 % and 90 % intervals. The rows are in <dir>/switch/*.json.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

type Known = { known: true; value: number } | { known: false };
type Summary = { n: number; meanAbs: Known; bias: Known };
type Table = { ai: Summary; human: Summary };
type Coverage = { row: string; level: number; ai: { n: number; covered: number }; human: { n: number; covered: number } };
type Report = { forecasts: { horizon: number; basis: string; lapTime: Table; position: Table }[]; coverage: Coverage[]; drawnUnknown?: number };

const dir = process.argv[2];
if (dir === undefined) throw new Error('usage: score-summary.ts <dir>');
const read = (path: string): Report | undefined => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Report) : undefined);
const num = (k: Known | undefined): string => (k?.known === true ? k.value.toFixed(2) : '-');
const percent = (c: { n: number; covered: number } | undefined): string => (c === undefined || c.n === 0 ? '-' : `${((100 * c.covered) / c.n).toFixed(0)}%`);
const failures: string[] = [];
for (const file of readdirSync(join(dir, 'main')).filter((f) => f.endsWith('.json')).sort()) {
  const name = basename(file, '.json');
  const was = read(join(dir, 'main', file));
  const now = read(join(dir, 'switch', file));
  console.log(`\n${name}`);
  if (now === undefined) {
    failures.push(`${name}: no switch report`);
    continue;
  }
  const casesOf = (r: Report | undefined): number => (r?.forecasts ?? []).reduce((n, f) => n + f.lapTime.ai.n + f.lapTime.human.n, 0);
  const [cases, before] = [casesOf(now), casesOf(was)];
  const drawn = now.coverage.reduce((n, c) => n + c.ai.n + c.human.n, 0);
  console.log(`  forecast cases: ${cases}, main ${before}${cases < before ? '  FEWER THAN MAIN' : ''}`);
  if (cases === 0 && before > 0) failures.push(`${name}: no forecast case, main has ${before}`);
  else if (cases > 0 && drawn === 0) failures.push(`${name}: no coverage (drawn races unknown: ${now.drawnUnknown ?? 0} cases)`);
  console.log(`  drawn races unknown: ${now.drawnUnknown ?? 0}`);
  for (const f of now.forecasts.filter((x) => x.basis === 'wear')) {
    const old = was?.forecasts.find((x) => x.horizon === f.horizon && x.basis === f.basis);
    for (const kind of ['lapTime', 'position'] as const) {
      const at = (level: number): Coverage | undefined => now.coverage.find((c) => c.row === `h${f.horizon}.${f.basis}.${kind}` && c.level === level);
      for (const who of ['ai', 'human'] as const) {
        const [n, o] = [f[kind][who], old?.[kind][who]];
        if (n.n === 0) continue;
        console.log(`  h${f.horizon} ${kind} ${who}  n ${n.n} (${o?.n ?? '-'})  abs ${num(n.meanAbs)} (${num(o?.meanAbs)})  bias ${num(n.bias)} (${num(o?.bias)})  in50 ${percent(at(0.5)?.[who])}  in90 ${percent(at(0.9)?.[who])}`);
      }
    }
  }
}
for (const f of failures) console.error(`SCORE FAIL: ${f}`);
if (failures.length > 0) process.exit(1);
