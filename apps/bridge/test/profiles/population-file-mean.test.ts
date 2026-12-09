// Task POPFILE (supervisor ruling, the user's answer (a), 2026-11-26): the track population's declared default of a
// `file: 'track'` entry is the mean of that field over every committed track file that holds it (the grid's mean, as
// `ratings.paceRef` is the ratings file's, R70), its spread the declaration's; no file holding it → unknown (C3). Source
// text "track files: mean of <field> over N files". The committed track files (C84: committed reference files) and the
// synthetic ones of `./support.ts`; the mean is computed here from the files themselves.
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import { known, unknown, type EntryDeclaration, type ProfileValue, type TrackFile } from '@pitwall/domain';
import { committedTrackFiles, declaredValue, type DefaultSources, type TrackFiles } from '../../src/profiles/defaults.ts';
import { loadTrackFile, TRACKS_DIR } from '../../src/track-files/load.ts';
import { LANE, NO_FILE_TRACK, OTHER_LANE_MS, RATINGS, trackFiles, ZANDVOORT, ZANDVOORT_LANE_MS } from './support.ts';

const POP = 'track:population';
const KEY = 'pit-loss.laneMs.green';

/** The catalogue's declaration of `KEY` (a `file: 'track'` entry). */
function catalogueEntry(): EntryDeclaration {
  const e = ALL_ENTRIES.find((x) => x.key === KEY);
  if (e === undefined) throw new Error(`${KEY} is not in the catalogue`);
  return e;
}

const num = (v: ProfileValue): number => (v.value.known ? v.value.value : Number.NaN);
const sourcesOf = (tracks: TrackFiles): DefaultSources => ({ tracks, ratings: RATINGS });

/** A committed file's green lane loss (R86: `defaults.pitLaneLossMs.green`, the catalogue's field), read here through its `Known` and `TrackDefault` wrappers; `undefined` where it holds none. */
function greenOf(file: TrackFile): number | undefined {
  const g = file.defaults.pitLaneLossMs.green;
  return g.known ? g.value.value : undefined;
}

describe("the track population's declared default of a track-file entry (POPFILE; ruling (a))", () => {
  it('is the mean of defaults.pitLaneLossMs.green over every committed track file holding it, ± the declaration\'s spread', () => {
    const tracks = committedTrackFiles(TRACKS_DIR, (id, dir) => loadTrackFile(id, dir));
    const values = tracks.ids().flatMap((id) => {
      const f = tracks.get(id);
      const v = f.known ? greenOf(f.value) : undefined;
      return v === undefined ? [] : [v];
    });
    expect(values.length).toBeGreaterThan(1);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const entry = catalogueEntry();
    expect(entry.declared).toMatchObject({ file: 'track', field: 'defaults.pitLaneLossMs.green' });
    const v = declaredValue(entry, POP, sourcesOf(tracks));
    expect(v.value.known).toBe(true);
    expect(num(v)).toBeCloseTo(mean, 9);
    expect([v.total, v.own, v.df]).toEqual([entry.declared.spread, entry.declared.spread, 0]);
    expect(v.source).toEqual({ kind: 'declared', from: `track files: mean of defaults.pitLaneLossMs.green over ${values.length} files` });
  });

  it('the synthetic files 17 019 and 21 000 give 19 009.5, the declaration\'s spread, over 2 files', () => {
    const v = declaredValue(LANE, POP, sourcesOf(trackFiles()));
    expect(num(v)).toBeCloseTo((ZANDVOORT_LANE_MS + OTHER_LANE_MS) / 2, 9);
    expect(v.total).toBe(LANE.declared.spread);
    expect(v.source).toEqual({ kind: 'declared', from: 'track files: mean of defaults.pitLossMs.green over 2 files' });
  });

  it('a file lacking the field is left out of the mean (never counted as 0)', () => {
    const base = trackFiles();
    const zandvoort = base.get(ZANDVOORT);
    if (!zandvoort.known) throw new Error('no Zandvoort file');
    const lacking: TrackFile = {
      ...zandvoort.value, trackId: 11, name: 'Lacking',
      defaults: { ...zandvoort.value.defaults, pitLossMs: { ...zandvoort.value.defaults.pitLossMs, green: unknown('notApplicable') } },
    };
    const tracks: TrackFiles = {
      ids: () => [...base.ids(), 11],
      get: (id) => (id === 11 ? known(lacking, 0) : base.get(id)),
    };
    const v = declaredValue(LANE, POP, sourcesOf(tracks));
    expect(num(v)).toBeCloseTo((ZANDVOORT_LANE_MS + OTHER_LANE_MS) / 2, 9);
    expect(v.source).toEqual({ kind: 'declared', from: 'track files: mean of defaults.pitLossMs.green over 2 files' });
  });

  it('no file holding the field gives unknown (C3), spreads 0, never 0', () => {
    const none: TrackFiles = { ids: () => [], get: () => unknown('notApplicable') };
    const v = declaredValue(LANE, POP, sourcesOf(none));
    expect(v.value).toEqual(unknown('notApplicable'));
    expect([v.total, v.own]).toEqual([0, 0]);
    const missingField: EntryDeclaration = { ...LANE, declared: { ...LANE.declared, field: 'defaults.noSuchField' } as EntryDeclaration['declared'] };
    expect(declaredValue(missingField, POP, sourcesOf(trackFiles())).value).toEqual(unknown('notApplicable'));
  });

  it('a track still reads its own file; a track without one stays unknown', () => {
    const sources = sourcesOf(trackFiles());
    expect(num(declaredValue(LANE, `track:${ZANDVOORT}`, sources))).toBe(ZANDVOORT_LANE_MS);
    expect(declaredValue(LANE, `track:${NO_FILE_TRACK}`, sources).value).toEqual(unknown('notApplicable'));
  });
});
