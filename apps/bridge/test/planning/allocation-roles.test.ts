// The planning round's tyre roles cover the allocation (simulator switch Task D; R92; reviews B19, N8; C62c, C62d): the
// association the planning replay's final pass and the planning job read names a tyre profile for each actual compound
// of the qualifying's sets at its end, as the live start association does (the player car's sets,
// `feed-pipeline.ts`' `compoundsOf`), so a compound the qualifying never ran is still refined, drawn and offered.
//
// The synthetic qualifying's sets (`test-support/recordings`): soft C4 (code 17, fitted), medium C3 (18), hard C2 (19);
// the job's run snapshot names only the fitted soft's profile (as the qualifying's final association does for a
// qualifying run on softs alone). Synthetic sessions in fresh temporary data dirs (C84); the race-model profile store
// with the catalogue's entries on a temporary data dir, its values the job's snapshot.
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_ENTRIES, refinedId, ZERO_POINTS, type LiveOutput } from '@pitwall/analysis';
import { IMPORTED, type Association, type Known, type RunSnapshot } from '@pitwall/domain';
import { loadFeatureConfig } from '../../src/feature-config.ts';
import { FEATURES } from '../../src/features/index.generated.ts';
import { replayForPlanning, type PlanningReplay } from '../../src/planning/replay.ts';
import type { ReplayJob } from '../../src/storage/rebuild-service-types.ts';
import { committedTrackFiles } from '../../src/profiles/defaults.ts';
import { loadTrackFile, TRACKS_DIR } from '../../src/track-files/load.ts';
import { opener, RATINGS, tempDataDir } from '../profiles/support.ts';
import { cleanUp, newPlace, QUALIFYING_CARS, RULES, silent, storeQualifying, TRACK, type Place } from './round-harness.ts';

const stores = opener();
afterEach(async () => {
  await cleanUp();
  stores.closeAll();
});

const RACE_LAPS = 5;
/** The player (#2 of team 0) and its teammate (#64): the round's cars (`QUALIFYING_CARS`). */
const PLAYER = 19;
const TEAMMATE = 18;
/** The allocation's slicks by game code (`test-support/recordings`' sets): the fitted soft, the medium and the hard. */
const SOFT = 17;
const MEDIUM = 18;
const HARD = 19;

/**
 * The qualifying's final association as the round names it: only the fitted soft's tyre profile; each AI-driven slot's
 * AI driver (C62c: the start association names each AI driver's one profile; the synthetic session's AI driver ids are
 * the slots', `ScenarioBuilder`), the player's human-driven slot none (unassigned: driver defaults).
 */
const softOnly = (): Association => ({
  track: `track:${TRACK}`,
  car: QUALIFYING_CARS.map((c) => `car:${c.teamId}`),
  tyre: { [SOFT]: `tyre:${SOFT}` },
  aiDriver: QUALIFYING_CARS.map((_, slot) => (slot === PLAYER ? null : `driver:ai:${slot}`)),
  humanDriver: QUALIFYING_CARS.map(() => null),
});

/**
 * A run snapshot of the race-model store (catalogue entries), as the runner resolves it when a round opens: the
 * committed track files (C84 allows committed files), so the qualifying's track is among them.
 */
function roundSnapshot(): RunSnapshot {
  const tracks = committedTrackFiles(TRACKS_DIR, (trackId, dir) => loadTrackFile(trackId, dir));
  const store = stores.open(tempDataDir(), { entries: ALL_ENTRIES, tracks, ratings: RATINGS, stored: () => ({ trackIds: [], teamIds: [], aiDriverIds: [] }), zeroPoints: ZERO_POINTS });
  store.ensureFor({ trackId: TRACK, teamIds: [], aiDriverIds: [], compounds: [] });
  return { fingerprint: 'fp-round', values: store.resolvedAll(), start: softOnly() };
}

async function replay(place: Place): Promise<PlanningReplay> {
  const qualifying = await storeQualifying(place);
  const job: ReplayJob = {
    pwrecPath: qualifying.file,
    basisOverride: [],
    laps: RACE_LAPS,
    raceLength: 'short',
    sets: 'carried',
    conditions: IMPORTED,
    profiles: null,
    snapshot: roundSnapshot(),
    associations: [],
  };
  const result = await replayForPlanning(job, { dbPath: join(place.dirs.root, 'live.db'), config: loadFeatureConfig(place.dirs.root, FEATURES), rulesVersion: RULES, log: silent, features: FEATURES });
  expect(result).not.toBeNull();
  return result!;
}

describe("the planning round's tyre roles cover the allocation (B19, N8)", { timeout: 300_000 }, () => {
  it('the final pass refines a profile for every slick of the qualifying\'s sets, the never-run medium and hard included', async () => {
    const result = await replay(newPlace());
    const outputs = result.outputs;
    expect(outputs, 'the final pass ran').toBeDefined();
    // the tyre profiles some refined output's next values hold (the planning target, review A5)
    const refinedTyres = new Set<string>();
    for (const [id, out] of outputs!) {
      if (!id.startsWith(refinedId(''))) continue;
      const k = out as Known<LiveOutput>;
      if (k.known) for (const profile of Object.keys(k.value.next)) if (profile.startsWith('tyre:')) refinedTyres.add(profile);
    }
    for (const code of [SOFT, MEDIUM, HARD]) expect([...refinedTyres], `tyre:${code} refined`).toContain(`tyre:${code}`);
  });

  it("the planning job offers a compound the qualifying never ran: our cars' grid start names the hard's and the medium's profiles and models both", async () => {
    const result = await replay(newPlace());
    const start = result.input?.start;
    expect(start?.known, start?.known === false ? start.reason : 'no input').toBe(true);
    if (start?.known !== true) return;
    const sp = start.value;
    expect(sp.roles?.tyres.medium, "the medium's tyre role").toBe(`tyre:${MEDIUM}`);
    expect(sp.roles?.tyres.hard, "the hard's tyre role").toBe(`tyre:${HARD}`);
    for (const car of [PLAYER, TEAMMATE]) {
      expect(sp.model?.cars[car]?.lap.medium, `car ${car}: the medium's lap values`).toBeTruthy();
      expect(sp.model?.cars[car]?.lap.hard, `car ${car}: the hard's lap values`).toBeTruthy();
    }
    // drawn like the rest (math §12): the hard's values are among the draw's inputs
    expect(sp.profileDraws?.values.some((v) => v.ref.startsWith(`tyre:${HARD}|`)), "the hard's values drawn").toBe(true);
  });
});
