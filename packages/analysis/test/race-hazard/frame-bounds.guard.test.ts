// B5FIX (C89 review of batch 5, findings 2 and 3; C26, C44): `race-hazard`'s and `incident-rates`' code compares no
// frame against a span bound itself (`.startFrame` / `.endFrame` on either side of `<`, `<=`, `>`, `>=`, `==`, `===`,
// `!=`, `!==`): membership is the projection module's (`situationAt`, `spansOverlapping`, C26). And `race-hazard`'s
// periods decide nothing per session-phase kind themselves: no kind literal of `session-phase-race` in its code; the
// cut-short effect is a behaviour-table row read through `rowOf` (C44).
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sessionPhaseRaceSpans } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const FOLDERS = ['packages/analysis/src/race-hazard', 'packages/analysis/src/incident-rates'];

/** `text` without its comments (line and block), so a doc comment naming a bound is no comparison. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** A comparison operator (an arrow's `>` is none). */
const OP = String.raw`(?:<=?|(?<![=-])>=?|[!=]==?)`;
/** A span bound on either side of a comparison. */
const BOUND_COMPARISON = new RegExp(String.raw`\.(?:start|end)Frame\b\s*${OP}|${OP}\s*[\w$.]*\.(?:start|end)Frame\b`);

const filesOf = (folder: string): string[] =>
  readdirSync(join(ROOT, folder))
    .filter((f) => f.endsWith('.ts'))
    .sort()
    .map((f) => join(ROOT, folder, f));

/** Every line of code (comments left out) under `FOLDERS` that compares a span bound, as `file:line: code`. */
const comparisons = (): string[] =>
  FOLDERS.flatMap(filesOf).flatMap((file) =>
    codeOf(readFileSync(file, 'utf8'))
      .split('\n')
      .flatMap((line, i) => (BOUND_COMPARISON.test(line) ? [`${relative(ROOT, file)}:${i + 1}: ${line.trim()}`] : [])),
  );

describe('no own frame comparison against a span bound (C26)', () => {
  it("race-hazard's and incident-rates' code compares no frame against a span's start or end frame", () => {
    expect(comparisons()).toEqual([]);
  });

  it('the check finds a one-sided comparison on either side, and no arrow or call', () => {
    const hits = ['span.endFrame > from', 'next.startFrame === span.endFrame', 's.startFrame < at', 'if (finish <= span.startFrame) x'];
    for (const h of hits) expect(BOUND_COMPARISON.test(h), h).toBe(true);
    const misses = ['(next) => next.startFrame', 'leaderLapAt(laps, open.startFrame) - 1', 'situationAt(view, span.endFrame)', 'const x = span.endFrame;'];
    for (const m of misses) expect(BOUND_COMPARISON.test(m), m).toBe(false);
  });
});

describe('race-hazard periods decide no session-phase kind themselves (C44)', () => {
  it("periods.ts names no session-phase-race kind in its code and reads the behaviour table's rowOf", () => {
    const code = codeOf(readFileSync(join(ROOT, 'packages/analysis/src/race-hazard/periods.ts'), 'utf8'));
    const named = sessionPhaseRaceSpans.kinds.filter((kind) => new RegExp(String.raw`['"\`]${kind}['"\`]`).test(code));
    expect(named).toEqual([]);
    expect(code).toMatch(/\browOf\b/);
    expect(code).toMatch(/from '\.\/behaviour\.ts'/);
  });
});
