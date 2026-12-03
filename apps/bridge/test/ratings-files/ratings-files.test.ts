// The committed ratings files and their loader (C62b). Fixtures are committed segments (C84); temporary directories
// for the loader's version rules, never the data dir.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DriverRatings, RatingsFile } from '@pitwall/domain';
import { decode, PacketId } from '@pitwall/protocol';
import { readPwrec } from '../../src/pwrec/reader.ts';
import { SEGMENTS, segmentPath } from '../../../../test-support/segments.ts';
import { RATINGS_DIR, ratingsFor, readRatingsFiles } from '../../src/ratings-files/load.ts';

const normalise = (name: string): string => name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
const RATED_FIELDS = ['overall', 'pace', 'awareness', 'experience', 'racecraft'] as const;
const isRating = (value: unknown): boolean => value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100);
const isDriverRatings = (value: unknown): value is DriverRatings => {
  if (typeof value !== 'object' || value === null) return false;
  const d = value as Record<string, unknown>;
  return typeof d['name'] === 'string' && (d['idFrom'] === 'participants' || d['idFrom'] === 'pdf') && RATED_FIELDS.every((f) => isRating(d[f]));
};
/** Structural check of `RatingsFile`: its fields and every driver's. */
function isRatingsFile(value: unknown): value is RatingsFile {
  if (typeof value !== 'object' || value === null) return false;
  const f = value as Record<string, unknown>;
  return (
    typeof f['version'] === 'string' &&
    Array.isArray(f['gameVersions']) && f['gameVersions'].every((v) => typeof v === 'string') &&
    typeof f['source'] === 'string' &&
    typeof f['publishedAt'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f['publishedAt']) &&
    typeof f['drivers'] === 'object' && f['drivers'] !== null &&
    Object.entries(f['drivers']).every(([id, d]) => /^\d+$/.test(id) && isDriverRatings(d))
  );
}

const file = (version: string, publishedAt: string, gameVersions: string[]): RatingsFile => ({ version, gameVersions, source: 'test', publishedAt, drivers: {} });
function ratingsDir(...files: RatingsFile[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'ratings-files-'));
  for (const f of files) writeFileSync(join(dir, `${f.version}.json`), JSON.stringify(f));
  return dir;
}

describe('the committed ratings files', () => {
  it('every one validates against RatingsFile', () => {
    const files = readRatingsFiles();
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(isRatingsFile(f), f.version).toBe(true);
    expect(RATINGS_DIR).toContain('data');
  });

  it("the 2025 grid's twenty drivers all have overall and pace", () => {
    const { file: newest } = ratingsFor(null);
    const rated = Object.values(newest.drivers).filter((d) => d.overall !== null && d.pace !== null);
    expect(rated).toHaveLength(20);
  });

  it("every AI driver id in the committed segments' Participants packets has the same name in the newest ratings file", async () => {
    const { file: newest } = ratingsFor(null);
    const seen = new Map<number, string>();
    for (const segment of Object.values(SEGMENTS)) {
      for await (const record of readPwrec(segmentPath(segment))) {
        const decoded = decode(record.payload);
        if (!decoded.ok || decoded.packet.packetId !== PacketId.participants) continue;
        const { participants, numActiveCars } = decoded.packet;
        for (const p of participants.slice(0, numActiveCars)) if (p.aiControlled === 1 && p.driverId !== 255) seen.set(p.driverId, p.name);
      }
    }
    expect(seen.size).toBeGreaterThan(0);
    for (const [id, name] of seen) {
      const entry = newest.drivers[String(id)];
      if (entry === undefined) continue; // a driver outside the 2025 grid has no entry: unknown ratings
      expect(normalise(entry.name), `driver id ${id}`).toBe(normalise(name));
    }
  });
});

describe('ratingsFor', () => {
  it('an unknown game version gets the newest file, newest: true', () => {
    const dir = ratingsDir(file('old', '2025-01-01', ['1.0']), file('new', '2026-05-20', []));
    expect(ratingsFor('9.9', dir)).toMatchObject({ file: { version: 'new' }, newest: true });
    expect(ratingsFor(null, dir)).toMatchObject({ file: { version: 'new' }, newest: true });
  });

  it('a version a file lists gets that file, newest: false', () => {
    const dir = ratingsDir(file('old', '2025-01-01', ['1.0']), file('new', '2026-05-20', []));
    expect(ratingsFor('1.0', dir)).toMatchObject({ file: { version: 'old' }, newest: false });
  });

  it('a driver id missing from the file has no entry, so ratings are unknown', () => {
    const { file: newest } = ratingsFor(null);
    expect(newest.drivers['4']).toBeUndefined(); // Massa: in the game, not on the 2025 grid
    expect(newest.drivers['255']).toBeUndefined(); // the placeholder slot
  });
});
