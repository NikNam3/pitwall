// The garage's cell budget (mockups docs/design/race-model/, gen.mjs: `E`, `LW`, `RUN`, `A`, `SW`), so every tab fits
// the declared sizes (widget.ts: full 134×31, compact 74×12). Every tab draws the tab line and the status line (blank, or
// the bridge's last rejection) above its body. A list longer than its room shows what fits and `⋮ n` for the rest; the
// wheel moves it (window-local, C73).
//  - profiles: the tree (22 cells) beside the entries. Full: marker, key 31, value 9 with the override mark, ± 7, unit 6,
//    source 20, stale 5 (86 cells; PARENT stays out, round 1 Q1 b). Compact: key 22, value, ±, stale (49 cells);
//  - learn: full: the stored sessions (25 cells) beside the summary (marker, profile 14, N 3, key 28, old and new 18
//    each, Δσ 5, flags 9: 105 cells); compact: the summary without the old and new values (59 cells);
//  - session: #, team, car, AI driver, person, NOW (62 cells; SET stays out, round 1 Q1 b); compact drops CAR;
//  - stored: the sessions (32 cells) beside a stored session's association (73 cells); compact: the sessions only.

export type Mode = 'full' | 'compact';

export const LEAD = ' ';
export const GAP = ' ';
/** Between two panes. */
export const PANE_GAP = 2;
/** The tab line and the status line. */
export const HEAD_LINES = 2;

/** The profile tree's width and its stale count's. */
export const TREE = { width: 22, count: 3 } as const;
/** An entry row's cells. */
export const ENTRY = {
  full: { key: 31, value: 9, spread: 7, unit: 6, source: 20, stale: 5 },
  compact: { key: 22, value: 9, spread: 7, unit: 0, source: 0, stale: 5 },
} as const;
/** The learning run's session list and summary cells. */
export const RUN = {
  sessions: 25,
  full: { profile: 14, n: 3, key: 28, value: 7, spread: 7, unit: 4, dSigma: 5, flags: 9 },
  compact: { profile: 14, n: 3, key: 22, value: 0, spread: 0, unit: 0, dSigma: 5, flags: 9 },
} as const;
/** A session list row: the toggle, the day, the kind, the track. */
export const SESSION_ROW = { toggle: 3, day: 6, kind: 2, track: 10 } as const;
/** The drill-down's cells (learning-preview.html `V`, `S`). */
export const DRILL = { key: 29, value: 7, spread: 7, unit: 4, own: 9 } as const;
/** The association rows (association.html `A`). */
export const CAR = { n: 3, team: 12, car: 12, ai: 11, person: 12, now: 6, laps: 3, role: 14 } as const;
/** The stored list's width (association-correction.html `SW`) and its cells. */
export const STORED = { width: 32, session: 20, unassigned: 4, mark: 4 } as const;
/** A hyperparameter field's width. */
export const HYPER_FIELD = 4;

/** What a list shows in `room` lines, scrolled by `offset`: the shown items and how many are hidden (one line says so). */
export type Window<T> = { shown: T[]; hidden: number };

/** The items that fit in `room` lines from `offset`; when they do not all fit, the last line is `⋮ n`. */
export function windowOf<T>(items: readonly T[], room: number, offset: number): Window<T> {
  if (items.length <= room) return { shown: [...items], hidden: 0 };
  const fits = Math.max(0, room - 1);
  const start = Math.max(0, Math.min(offset, items.length - fits));
  const shown = items.slice(start, start + fits);
  return { shown, hidden: items.length - shown.length };
}

/** The offset after one wheel step over a list of `count` items in `room` lines. */
export function scrolled(offset: number, delta: number, count: number, room: number): number {
  const max = Math.max(0, count - Math.max(0, room - 1));
  return Math.max(0, Math.min(max, offset + Math.sign(delta) * 3));
}

/** Parts packed into lines of at most `width` cells, `gap` apart; a part wider than a line has a line of its own. */
export function packed(parts: readonly string[], width: number, gap: number): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];
  let used = 0;
  for (const p of parts) {
    const need = line.length === 0 ? p.length : used + gap + p.length;
    if (line.length > 0 && need > width) {
      lines.push(line);
      line = [];
      used = 0;
    }
    used = line.length === 0 ? p.length : used + gap + p.length;
    line.push(p);
  }
  if (line.length > 0) lines.push(line);
  return lines;
}
