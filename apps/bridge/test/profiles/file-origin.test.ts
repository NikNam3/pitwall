// Only a file's value takes the file layer (R85; simulator switch Task J ruling Q4 a; R94; C62a, C62b): a declared value's
// source names the committed file it comes from (`file: 'track' | 'ratings'`), absent for a value no file states, an
// entry's `otherwise` included (`pit-loss.stretchEnd` on a track whose file lacks `defaults.pitStretchEndFraction`).
// So a track holding its entry's `otherwise` is no filed track: `fileStatedOf` (the rediscovery check's file-stated start)
// gives it no file value. Learning's parent and `fileLayerOf`'s `filed()` are tested beside their owners
// (`learn/every-profile.test.ts`, analysis's `pit-loss/file-layer.test.ts`). Synthetic track files over the committed
// Zandvoort copy (`./support.ts`); the planted share is this file's own.
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES } from '@pitwall/analysis';
import { known, type EntryDeclaration, type ProfileId, type ProfileValue, type TrackFile } from '@pitwall/domain';
import { fileStatedOf } from '../../src/profiles/check/registry-chain.ts';
import { declaredValue, type DefaultSources, type TrackFiles } from '../../src/profiles/defaults.ts';
import { LANE, NO_FILE_TRACK, PACE_RATING, RATINGS, STOP, trackFiles, ZANDVOORT } from './support.ts';

const KEY = 'pit-loss.stretchEnd';
/** A track whose file states the stretch end. */
const STATED = 12;
const STATED_SHARE = 0.13;

/** The catalogue's declaration of `KEY`. */
function catalogueEntry(): EntryDeclaration {
  const e = ALL_ENTRIES.find((x) => x.key === KEY);
  if (e === undefined) throw new Error(`${KEY} is not in the catalogue`);
  return e;
}

/** `trackFiles()` plus track `STATED`: Zandvoort's copy whose defaults state the stretch end. */
function withStated(): TrackFiles {
  const base = trackFiles();
  const zandvoort = base.get(ZANDVOORT);
  if (!zandvoort.known) throw new Error('no Zandvoort file');
  const stated: TrackFile = {
    ...zandvoort.value,
    trackId: STATED,
    name: 'Stated',
    defaults: { ...zandvoort.value.defaults, pitStretchEndFraction: known({ value: STATED_SHARE, source: 'test' }, 0) },
  };
  return { ids: () => [...base.ids(), STATED], get: (id) => (id === STATED ? known(stated, 0) : base.get(id)) };
}

const sources = (): DefaultSources => ({ tracks: withStated(), ratings: RATINGS });
const num = (v: ProfileValue): number => (v.value.known ? v.value.value : Number.NaN);
const fileOf = (v: ProfileValue): unknown => (v.source.kind === 'declared' ? v.source.file : 'not declared');

describe("a declared value's source names its file (R85, ruling Q4 a)", () => {
  it("pit-loss.stretchEnd on a track whose file lacks the field: its otherwise (0.10 ± 0.08), its source naming no file", () => {
    const zandvoort = withStated().get(ZANDVOORT);
    // the committed copy predates the field: absent or unknown
    const field = zandvoort.known ? (zandvoort.value.defaults.pitStretchEndFraction as { known: boolean } | undefined) : undefined;
    expect(field?.known === true, 'the copy states no stretch end').toBe(false);
    const v = declaredValue(catalogueEntry(), `track:${ZANDVOORT}`, sources());
    expect(num(v)).toBeCloseTo(0.1, 12);
    expect(v.total).toBeCloseTo(0.08, 12);
    expect(v.source.kind).toBe('declared');
    expect('file' in v.source, JSON.stringify(v.source)).toBe(false);
  });

  it('on a track without any file: the same otherwise, naming no file', () => {
    const v = declaredValue(catalogueEntry(), `track:${NO_FILE_TRACK}`, sources());
    expect(num(v)).toBeCloseTo(0.1, 12);
    expect('file' in v.source, JSON.stringify(v.source)).toBe(false);
  });

  it("on a track whose file states it: the file's value ± 0.03, its source naming the track file", () => {
    const v = declaredValue(catalogueEntry(), `track:${STATED}`, sources());
    expect(num(v)).toBeCloseTo(STATED_SHARE, 12);
    expect(v.total).toBeCloseTo(0.03, 12);
    expect(fileOf(v)).toBe('track');
  });

  it("a track-file entry's value names the track file; a ratings-file entry's the ratings file; a declared number none", () => {
    expect(fileOf(declaredValue(LANE, `track:${ZANDVOORT}`, sources()))).toBe('track');
    expect(fileOf(declaredValue(PACE_RATING, 'driver:ai:0', sources()))).toBe('ratings');
    expect('file' in declaredValue(STOP, 'driver:ai:0', sources()).source).toBe(false);
  });
});

describe("the rediscovery check's file-stated start (`fileStatedOf`): only a file's value (R85, ruling Q4 a)", () => {
  const stated = (track: number): ProfileValue | undefined => {
    const id: ProfileId = `track:${track}`;
    return fileStatedOf(id, declaredValue(catalogueEntry(), id, sources()));
  };

  it("a track whose file states the stretch end keeps that value", () => {
    const v = stated(STATED);
    expect(v === undefined ? undefined : num(v)).toBeCloseTo(STATED_SHARE, 12);
  });

  it("a track holding the entry's otherwise has no file-stated value: it starts as an unfiled track", () => {
    expect(stated(ZANDVOORT)).toBeUndefined();
    expect(stated(NO_FILE_TRACK)).toBeUndefined();
  });
});
