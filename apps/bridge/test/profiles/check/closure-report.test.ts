// `profiles closure --json`'s per-row detail (FIXRUN5 lane CHECK; run5 revision §6 D10; C47): the report (what `--json`
// writes, `JSON.stringify(report)`) holds, beside the cells, every held session's rows (`summary.bySession`): per stop
// its lane loss, its stationary time and the remainder as the row subtracted them (a stop under the SC inside its
// neutralised window too, D7); each cell its effective n by session and its ± from the sessions. Over the closure's
// level world with the run5 terms planted (`closure-world.ts`). Synthetic sessions only (C84).
import { describe, expect, it } from 'vitest';
import type { ClosureRow } from '@pitwall/analysis';
import { runClosureAll } from '../../../src/cli/commands/profiles.ts';
import { sessionName } from '../../../src/profiles/learn/chain.ts';
import { SC_LAPS, T_MS } from '../../../../../packages/analysis/test/shared/closure/support.ts';
import { BASE_ID, closureWorld, SC_STOPPER, STOP } from './closure-world.ts';

const ROUNDS = ['r0', 'r1', 'r2', 'hi'].map((round) => ({ round, levelMs: T_MS }));

describe('the closure report holds every row by session (D10)', async () => {
  const world = closureWorld(ROUNDS, { terms: true });
  const report = await runClosureAll({ sessions: world.sessions, chain: world.chain, levels: [BASE_ID], dataErrors: [] });
  // what --json writes
  const json = JSON.parse(JSON.stringify(report)) as typeof report;
  const bySession = json.summary.bySession ?? [];

  it('every session read, in the closure\'s order, with its track, setting and rows; their count the report\'s', () => {
    expect(bySession.map((s) => s.session)).toEqual(world.sessions.map((s) => sessionName(s.ref)));
    expect(bySession.every((s) => s.track === 'track:26' && s.raceLength === 'full')).toBe(true);
    expect(bySession.reduce((n, s) => n + s.rows.length, 0)).toBe(report.rows);
  });

  it('each green stop row: the green lane loss, the stationary time (the mixture\'s mean), a remainder', () => {
    const stops = bySession.flatMap((s) => s.rows.filter((r) => r.window.kind === 'stop'));
    expect(stops.length).toBeGreaterThan(0);
    for (const r of stops) {
      expect(r.stop?.laneMs, `car ${r.car}`).toBeCloseTo(STOP.green, 3);
      expect(r.stop?.stationaryMs, `car ${r.car}`).toBeCloseTo(STOP.stationaryMs, 3);
      expect(typeof r.stop?.remainderMs).toBe('number');
    }
  });

  it("the stop under the SC: its neutralised window's row carries its SC lane loss and stationary time (D7)", () => {
    const races = bySession.filter((s) => s.session.includes('-race'));
    expect(races.length).toBe(ROUNDS.length);
    for (const s of races) {
      const own = s.rows.find((r: ClosureRow) => r.window.kind === 'neutralised' && (r.car as number) === SC_STOPPER && r.window.laps.includes(SC_LAPS[0]));
      expect(own?.stop?.laneMs, s.session).toBeCloseTo(STOP.sc, 3);
      expect(own?.stop?.stationaryMs, s.session).toBeCloseTo(STOP.stationaryMs, 3);
    }
  });

  it('every cell its effective n by session (at most the sessions read) and a ± by session', () => {
    for (const c of [...json.summary.byTrack, ...json.summary.bySetting]) {
      expect(c.sessions, `${c.kind}`).toBeGreaterThanOrEqual(1);
      expect(c.sessions as number).toBeLessThanOrEqual(world.sessions.length);
      // JSON writes an infinite ± (one session) as null
      expect(c.sessionSeMs === null || typeof c.sessionSeMs === 'number', `${c.kind}`).toBe(true);
    }
    const stint = json.summary.bySetting.find((c) => c.kind === 'stint' && c.raceLength === 'full');
    expect(stint?.sessions).toBe(world.sessions.length);
    expect(typeof stint?.sessionSeMs).toBe('number');
  });
});
