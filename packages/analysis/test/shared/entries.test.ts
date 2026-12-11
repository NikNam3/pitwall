// The race model's entry catalogue (Plan 1 F8, Plan 2 P0; C62a, C62b, C81): every entry declared once by its owner
// unit, with its generated entries (τs, per-setting values), its declared default by the amended default rule, its
// neutral start and the zero points; and the entry-keys document (`docs/superpowers/specs/2026-11-22-race-model-entry-keys.md`),
// which Plan 2's estimators build against, in step with it both ways (its tables list every key but the per-setting
// `<key>#<rl>` ones, which its rules describe). The generator's own rules are P1's tests. Committed reference files only
// (C84): the track files and the ratings files.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  known,
  profileKindOf,
  TEAM_IDS,
  unknown,
  type DriverRatings,
  type EntryDeclaration,
  type EntryKey,
  type ParentRef,
  type ProfileKind,
  type ProfileValue,
  type ProfilesView,
} from '@pitwall/domain';
import type { Calculator, EngineView, QuickCalculator } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES, entryOf, neutralOf, UNIT_ENTRIES, ZERO_POINTS } from '../../src/shared/entries/index.ts';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const DOC = readFileSync(join(ROOT, 'docs', 'superpowers', 'specs', '2026-11-22-race-model-entry-keys.md'), 'utf8');

/** The table rows (cells, trimmed) of the document's section `## <n>. …`, one per entry row (its first cell a key in backticks). */
function rowsOf(section: number): string[][] {
  const start = DOC.indexOf(`\n## ${section}. `);
  if (start === -1) throw new Error(`the entry-keys document has no section ${section}`);
  const end = DOC.indexOf('\n## ', start + 1);
  return DOC.slice(start, end === -1 ? undefined : end)
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => line.slice(1, -1).split(' | ').map((cell) => cell.trim()));
}
const unquote = (cell: string): string => cell.replace(/^`|`$/g, '');
/** A section's rows by key (its first cell). */
const byKey = (section: number): Map<EntryKey, string[]> => new Map(rowsOf(section).map((cells) => [unquote(cells[0] ?? ''), cells]));

const KEYS = byKey(1);
const DEFAULTS = byKey(2);
const PARENTS_ROWS = byKey(3);
const RESEARCH_ROWS = byKey(4);

/** A generated spread's key and the key it belongs to. */
const SPREAD = /^(.*)\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/;
/** The key a generated spread belongs to, through every level (`x.tauRound.tauBetween` → `x`), or the key itself. */
const ownKey = (key: EntryKey): EntryKey => {
  let own = key;
  for (let m = SPREAD.exec(own); m !== null; m = SPREAD.exec(own)) own = m[1] ?? own;
  return own;
};
/** A per-setting key (R68): the document's rules describe them, its tables do not list them. */
const isPerSetting = (key: EntryKey): boolean => key.includes('#');
/** The entries the document's tables list. */
const LISTED = ALL_ENTRIES.filter((e) => !isPerSetting(e.key));

/** The kinds of profile that hold an entry: every kind of its type for an each-entry, its holder's for a population entry. */
const KINDS_OF_TYPE: Readonly<Record<EntryDeclaration['type'], readonly ProfileKind[]>> = {
  track: ['track', 'trackPopulation'],
  car: ['car', 'carPopulation'],
  tyre: ['slick', 'inter', 'wet', 'tyrePopulation'],
  driver: ['aiDriver', 'person', 'aiPopulation', 'driverDefaults'],
};
const POPULATIONS = ['track:population', 'car:population', 'tyre:population', 'driver:ai-population', 'driver:defaults'];
const holdersOf = (e: EntryDeclaration): readonly string[] => e.holders ?? (e.holder === undefined ? [] : [e.holder]);
const kindsHolding = (e: EntryDeclaration): readonly ProfileKind[] => (e.scope === 'each' ? KINDS_OF_TYPE[e.type] : holdersOf(e).map(profileKindOf));

/** One parent of the document's syntax: `null`, `rating`, `zeroPoint <id>`, `<profile> · <key>` (`same`: the entry's own key). */
function parseRef(text: string, key: EntryKey): ParentRef {
  if (text === 'null') return null;
  if (text === 'rating') return { rating: true };
  if (text === 'file') return { file: true };
  const zero = /^zeroPoint (\S+)$/.exec(text);
  if (zero !== null) return { zeroPoint: zero[1] ?? '' };
  const ref = /^(\S+) · (\S+)$/.exec(text);
  if (ref === null) throw new Error(`${key}: not a parent: ${text}`);
  return { profile: ref[1] ?? '', key: ref[2] === 'same' ? key : (ref[2] ?? '') };
}

/** The parents the document gives an entry, by kind; `undefined` without a row. */
function parentsOf(key: EntryKey): Map<ProfileKind, ParentRef> | undefined {
  const cell = PARENTS_ROWS.get(key)?.[1];
  if (cell === undefined) return undefined;
  return new Map(
    cell.split('; ').map((part) => {
      const [kind, ref] = part.split(' = ');
      return [kind as ProfileKind, parseRef(ref ?? '', key)];
    }),
  );
}

/** The leading number of a variation cell, or `undefined` for `–`. */
const leadingNumber = (cell: string): number | undefined => {
  const match = /^(-?\d+(?:\.\d+)?)/.exec(cell);
  return match === null ? undefined : Number(match[1]);
};

const TRACK_FILES = readdirSync(join(ROOT, 'data', 'tracks'))
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(join(ROOT, 'data', 'tracks', name), 'utf8')) as Record<string, unknown>);
const RATINGS_FILES = readdirSync(join(ROOT, 'data', 'ratings'))
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(join(ROOT, 'data', 'ratings', name), 'utf8')) as { drivers: Record<string, Record<string, unknown>> });

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The value at a dotted `field` of a track file, `Known` and `TrackDefault` wrappers seen through: a number, `unknown` (a
 * `Known` that is not), or `missing` (no such field).
 */
function trackField(file: Rec, field: string): number | 'unknown' | 'missing' {
  const unwrap = (v: unknown): unknown => {
    let x = v;
    for (;;) {
      if (isRec(x) && typeof x.known === 'boolean') {
        if (!x.known) return 'unknown';
        x = x.value;
      } else if (isRec(x) && 'value' in x && typeof x.source === 'string') x = x.value;
      else return x;
    }
  };
  let node: unknown = file;
  for (const part of field.split('.')) {
    const here = unwrap(node);
    if (here === 'unknown') return 'unknown';
    if (!isRec(here) || !Object.hasOwn(here, part)) return 'missing';
    node = here[part];
  }
  const leaf = unwrap(node);
  return leaf === 'unknown' ? 'unknown' : typeof leaf === 'number' ? leaf : 'missing';
}

/** A profile value with `value`, as the run snapshot holds one. */
const pv = (value: number): ProfileValue => ({
  value: known(value, 0),
  total: 1,
  own: 1,
  df: 3,
  spreadKind: 'predictive',
  sensitivities: {},
  source: { kind: 'declared', from: 'test' },
  stale: false,
});

describe('the entry catalogue (Plan 1 F8, C62a)', () => {
  it('every key is unique and matches `<owner>.…`', () => {
    const keys = ALL_ENTRIES.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const { unit, entries } of UNIT_ENTRIES) {
      for (const e of entries) {
        expect(e.owner, e.key).toBe(unit);
        expect(e.key.startsWith(`${e.owner}.`), e.key).toBe(true);
        // `<owner>.<name>[.<qualifier>]`, a per-setting key `#<raceLength>` before any spread suffix (R68)
        expect(e.key, e.key).toMatch(/^[a-z][a-z-]*(\.[A-Za-z0-9]+)+(#[A-Za-z]+(\.[A-Za-z0-9]+)*)?$/);
        expect(entryOf(e.key)).toBe(e);
      }
    }
    expect(entryOf('no-unit.nothing')).toBeUndefined();
  });

  it('every declared default lies in its range or is unknown with a reason', () => {
    for (const e of ALL_ENTRIES) {
      const [lo, hi] = e.range;
      expect(lo < hi, e.key).toBe(true);
      const d = e.declared;
      if ('value' in d) {
        if (d.value.known) expect(d.value.value >= lo && d.value.value <= hi, `${e.key}: ${d.value.value} in [${lo}, ${hi}]`).toBe(true);
        else expect(d.value.reason.length > 0, e.key).toBe(true);
      } else if ('ratingsMean' in d || 'ratingsSd' in d) {
        // the grid's mean (R70) or standard deviation (math §4) of a ratings-file field
        for (const file of RATINGS_FILES) {
          const field = 'ratingsMean' in d ? d.ratingsMean : d.ratingsSd;
          const values = Object.values(file.drivers).map((driver) => driver[field]).filter((v): v is number => typeof v === 'number');
          const mean = values.reduce((a, b) => a + b, 0) / values.length;
          const sd = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length);
          const stat = 'ratingsMean' in d ? mean : sd;
          expect(values.length > 0 && stat >= lo && stat <= hi, `${e.key}: ${stat} in [${lo}, ${hi}]`).toBe(true);
        }
      } else if (d.file === 'track') {
        for (const file of TRACK_FILES) {
          const v = trackField(file, d.field);
          if (typeof v === 'number') expect(v >= lo && v <= hi, `${e.key}: track ${String(file.trackId)} ${v} in [${lo}, ${hi}]`).toBe(true);
        }
      } else {
        for (const file of RATINGS_FILES) {
          for (const [id, driver] of Object.entries(file.drivers)) {
            const v = driver[d.field];
            if (v !== null) expect(typeof v === 'number' && v >= lo && v <= hi, `${e.key}: driver ${id} ${String(v)}`).toBe(true);
          }
        }
      }
    }
  });

  it("the ratings' spread `ratings.paceSd` (RATSD; math §4): the grid's sd of `pace` on the AI population, game-stated, spread 0", () => {
    const e = entryOf('ratings.paceSd');
    expect(e, 'ratings.paceSd is declared').toBeDefined();
    if (e === undefined) return;
    expect([e.owner, e.type, e.scope, e.holder, e.frames, e.unit, e.kind, e.between]).toEqual(['ratings', 'driver', 'population', 'driver:ai-population', 'ai', 'points', 3, false]);
    expect(e.range).toEqual([0, 100]);
    // a sibling of `ratings.pace-ref`, of the same game-stated kind (the entry-keys document's §1 row)
    expect(e.estimator).toBe('ratings.pace-sd');
    expect(e.declared).toMatchObject({ ratingsSd: 'pace', spread: 0, from: { kind: 'ratingsSd', field: 'pace' } });
    expect([e.teaches, e.conditions]).toEqual([[], []]);
    // never learned: kept at the game's statement as its neutral start
    expect(neutralOf('ratings.paceSd')).toMatchObject({ gameStated: true });
  });

  it('β, `driver-pace.ratingGuess`, is learned (R89, supersedes R60\'s "never learned"): estimator driver-pace.rating-guess, the AI driver population\'s, kind 3, AI frames, taught by push sessions (practice, qualifying), its declared default from research (its parent)', () => {
    const e = entryOf('driver-pace.ratingGuess');
    expect(e, 'driver-pace.ratingGuess is declared').toBeDefined();
    if (e === undefined) return;
    expect([e.owner, e.type, e.scope, e.holder, e.frames, e.kind, e.estimator]).toEqual(['driver-pace', 'driver', 'population', 'driver:ai-population', 'ai', 3, 'driver-pace.rating-guess']);
    expect([...e.teaches].sort()).toEqual(['practice', 'qualifying']);
    expect(e.declared.from.kind).toBe('research');
    // a learned value starts from neutral in the from-neutral check, never from the game's statement
    expect(neutralOf('driver-pace.ratingGuess')).not.toMatchObject({ gameStated: true });
  });

  it("every entry's estimator id is owned by its owner unit", () => {
    for (const e of ALL_ENTRIES) expect(e.estimator.startsWith(`${e.owner}.`), `${e.key}: ${e.estimator}`).toBe(true);
    expect(entryOf('ratings.pace')?.estimator).toBe('ratings.game-stated');
  });

  it('a scope-population entry has a key no scope-each entry of its type uses', () => {
    const eachKeys = new Set(ALL_ENTRIES.filter((e) => e.scope === 'each').map((e) => `${e.type} ${e.key}`));
    for (const e of ALL_ENTRIES.filter((x) => x.scope === 'population')) expect(eachKeys.has(`${e.type} ${e.key}`), e.key).toBe(false);
  });

  it('every driver entry declares frames, no other entry does', () => {
    for (const e of ALL_ENTRIES) {
      if (e.type === 'driver') expect(['ai', 'human', 'both'], e.key).toContain(e.frames);
      else expect(e.frames, e.key).toBeUndefined();
    }
  });

  it('the entry-keys document lists, per entry, the parents its estimator must declare (math §4.2)', () => {
    const zeroIds = new Set(ZERO_POINTS.map((z) => z.id));
    for (const e of LISTED) {
      const parents = parentsOf(e.key);
      expect(parents, `${e.key}: no parents row`).toBeDefined();
      if (parents === undefined) continue;
      expect([...parents.keys()].sort(), e.key).toEqual([...kindsHolding(e)].sort());
      for (const [kind, ref] of parents) {
        if (ref === null || 'rating' in ref) {
          if (ref !== null) expect(kind, `${e.key}: a rating parent only for AI drivers`).toBe('aiDriver');
          continue;
        }
        if ('zeroPoint' in ref) {
          expect(zeroIds.has(ref.zeroPoint), `${e.key}: zero point ${ref.zeroPoint}`).toBe(true);
          continue;
        }
        if ('file' in ref) {
          expect('file' in e.declared, `${e.key}: a file parent only for a file-defaulted entry`).toBe(true);
          continue;
        }
        expect(entryOf(ref.key), `${e.key}: parent key ${ref.key}`).toBeDefined();
        expect(ref.profile === 'self' || POPULATIONS.includes(ref.profile), `${e.key}: parent profile ${ref.profile}`).toBe(true);
      }
    }
    // the rows math §4.2 and the plan name
    expect(parentsOf('driver-pace.offset')?.get('aiDriver')).toEqual({ rating: true });
    expect(parentsOf('driver-pace.offset')?.get('person')).toEqual({ profile: 'driver:defaults', key: 'driver-pace.offset' });
    expect(parentsOf('pit-stop.driverLevelOdds.1')?.get('aiDriver')).toEqual({ zeroPoint: 'ai-stop-odds-1-0' });
    expect(parentsOf('driver-pace.difficultySlope')?.get('aiDriver')).toEqual({ profile: 'driver:ai-population', key: 'session-levels.difficultySlope' });
    expect(parentsOf('wear-factors.trackCorrection.18')?.get('track')).toEqual({ profile: 'self', key: 'wear-factors.trackCorrection' });
    expect(parentsOf('driver-pace.ratingGuess')?.get('aiPopulation')).toBeNull();
    expect(parentsOf('pit-stop.repairMs')?.get('person')).toEqual({ profile: 'driver:defaults', key: 'pit-stop.repairMs' });
    expect(parentsOf('tyre-pace.lossPerPct')?.get('slick')).toEqual({ profile: 'tyre:population', key: 'tyre-pace.lossPerPct' });
    expect(parentsOf('tyre-pace.lossPerPct')?.get('inter')).toBeNull();
    expect(parentsOf('wet-pace.slope')?.get('slick')).toBeNull();
    for (const name of ['overall', 'pace', 'awareness', 'experience', 'racecraft']) {
      expect([...(parentsOf(`ratings.${name}`)?.values() ?? [])].every((ref) => ref === null), name).toBe(true);
    }
  });

  it('frames ai only on the game-input list (ratings.*, driver-pace.difficultySlope, driver-pace.ratingGuess, session-levels.difficultySlope) and their spreads', () => {
    const onList = (key: EntryKey): boolean => {
      const own = ownKey(key);
      return own.startsWith('ratings.') || own === 'driver-pace.difficultySlope' || own === 'driver-pace.ratingGuess' || own === 'session-levels.difficultySlope';
    };
    for (const e of ALL_ENTRIES.filter((x) => x.frames === 'ai')) expect(onList(e.key), e.key).toBe(true);
  });

  it('every population entry names a holder (its first holder where several hold it), every each-entry none', () => {
    for (const e of ALL_ENTRIES) {
      if (e.scope === 'population') {
        expect(POPULATIONS, e.key).toContain(e.holder);
        if (e.holders !== undefined) expect(e.holders[0], e.key).toBe(e.holder);
        // every holder is a population of the entry's own type
        for (const h of holdersOf(e)) expect(POPULATIONS.includes(h) && h.startsWith(`${e.type}:`), `${e.key}: ${h}`).toBe(true);
      } else {
        expect(e.holder, e.key).toBeUndefined();
        expect(e.holders, e.key).toBeUndefined();
      }
    }
  });

  it('every entry the entry-keys document gives a parent other than a root has between, and an entry with only root parents has none', () => {
    for (const e of LISTED) {
      const parents = [...(parentsOf(e.key)?.values() ?? [])];
      const hasNonRoot = parents.some((ref) => ref !== null);
      expect(e.between, e.key).toBe(hasNonRoot);
    }
  });

  it('no value stores a τ: ProfileValue has no level field', () => {
    type Forbidden = Extract<keyof ProfileValue, 'levels' | 'level' | 'tau' | `tau${string}` | `${string}Tau`>;
    // a compile error once ProfileValue gains such a field (the typecheck is the test)
    const none: [Forbidden] extends [never] ? true : false = true;
    expect(none).toBe(true);
    expect(Object.keys(pv(1)).filter((k) => /level|tau/i.test(k))).toEqual([]);
  });

  it("every declared default's from is file, game, literature, research or neutral, with its reference", () => {
    for (const e of ALL_ENTRIES) {
      const d = e.declared;
      expect(['file', 'ratingsMean', 'ratingsSd', 'game', 'literature', 'research', 'neutral'], e.key).toContain(d.from.kind);
      expect(d.from.note.trim().length > 10, `${e.key}: a reference`).toBe(true);
      if (d.from.kind === 'research') expect(d.from.note, e.key).toMatch(/research \d+/);
      if (d.from.kind === 'literature') expect(d.from.note, e.key).toMatch(/\d{4}|F1/);
      if ('file' in d) {
        expect(d.from.kind, e.key).toBe('file');
        expect(d.from.note.includes(d.field), `${e.key}: the note names its field`).toBe(true);
      } else if ('ratingsMean' in d) {
        expect(d.from.kind, e.key).toBe('ratingsMean');
        expect(d.from.note.includes(d.ratingsMean), `${e.key}: the note names its field`).toBe(true);
      } else if ('ratingsSd' in d) {
        expect(d.from.kind, e.key).toBe('ratingsSd');
        expect(d.from.field, e.key).toBe(d.ratingsSd);
        expect(d.from.note.includes(d.ratingsSd), `${e.key}: the note names its field`).toBe(true);
      } else expect(['file', 'ratingsMean', 'ratingsSd'], e.key).not.toContain(d.from.kind);
    }
  });

  it("every research default's spread is at least its entry's between-profile and between-session variation as the entry-keys document records it, and an AI-only research default on a driver entry is at least the AI–human gap where one is known (stop time: ≥ 0.8 s)", () => {
    const research = LISTED.filter((e) => e.declared.from.kind === 'research');
    expect([...RESEARCH_ROWS.keys()].sort()).toEqual(research.map((e) => e.key).sort());
    for (const e of research) {
      const [, spreadCell, betweenProfiles, betweenSessions, gap] = RESEARCH_ROWS.get(e.key) ?? [];
      expect(Number(spreadCell), `${e.key}: the document's spread`).toBe(e.declared.spread);
      for (const cell of [betweenProfiles, betweenSessions, gap]) {
        const n = leadingNumber(cell ?? '');
        if (n !== undefined) expect(e.declared.spread >= n, `${e.key}: spread ${e.declared.spread} ≥ ${n}`).toBe(true);
      }
      if (e.type === 'driver' && e.frames === 'both') expect(gap, `${e.key}: an AI–human gap cell`).toBeDefined();
    }
  });

  it('every entry has a neutral value for the from-neutral check', () => {
    for (const e of ALL_ENTRIES) {
      const n = neutralOf(e.key);
      expect(n, e.key).toBeDefined();
      if (n === undefined) continue;
      if ('gameStated' in n) {
        expect(('file' in e.declared && e.declared.file === 'ratings') || 'ratingsMean' in e.declared || 'ratingsSd' in e.declared, `${e.key}: only the ratings stay game-stated`).toBe(true);
        continue;
      }
      if ('fileStated' in n) {
        expect('file' in e.declared && e.declared.file === 'track', `${e.key}: only a track-file default is file-stated`).toBe(true);
        continue;
      }
      const [lo, hi] = e.range;
      expect(n.value >= lo && n.value <= hi, `${e.key}: neutral ${n.value} in [${lo}, ${hi}]`).toBe(true);
      expect(n.spread >= (hi - lo) / 4 - 1e-12, `${e.key}: neutral spread ${n.spread} ≥ range / 4`).toBe(true);
      const d = e.declared;
      if ('value' in d && d.from.kind === 'neutral' && d.value.known) expect([n.value, n.spread], `${e.key}: a neutral default is its own neutral start`).toEqual([d.value.value, d.spread]);
    }
    const keys = new Set(ALL_ENTRIES.map((e) => e.key));
    for (const { neutral } of UNIT_ENTRIES) for (const key of Object.keys(neutral)) expect(keys.has(key), `${key}: a neutral start of no entry`).toBe(true);
  });

  it('a spread of 0 only on ratings-file defaults (the ratings, their grid mean and standard deviation)', () => {
    for (const e of ALL_ENTRIES) {
      const ratings = ('file' in e.declared && e.declared.file === 'ratings') || 'ratingsMean' in e.declared || 'ratingsSd' in e.declared;
      if (ratings) expect(e.declared.spread, e.key).toBe(0);
      else expect(e.declared.spread > 0, e.key).toBe(true);
    }
  });

  it('every zero point names an existing key, and each key has at most one zero point per profile, kind or mean', () => {
    expect(new Set(ZERO_POINTS.map((z) => z.id)).size).toBe(ZERO_POINTS.length);
    const seen = new Set<string>();
    for (const z of ZERO_POINTS) {
      expect(entryOf(z.key), `${z.id}: ${z.key}`).toBeDefined();
      const e = entryOf(z.key);
      if (e !== undefined) expect(z.value >= e.range[0] && z.value <= e.range[1], `${z.id}: in range`).toBe(true);
      const on = 'profile' in z.on ? `profile ${z.on.profile}` : 'kind' in z.on ? `kind ${z.on.kind}` : 'meanOver' in z.on ? `mean ${z.on.meanOver.kind}` : `parent ${z.on.asParentOf}`;
      expect(seen.has(`${z.key} ${on}`), `${z.id}: a second zero point on ${on}`).toBe(false);
      seen.add(`${z.key} ${on}`);
      if ('profile' in z.on) expect(() => profileKindOf('profile' in z.on ? z.on.profile : ''), z.id).not.toThrow();
      expect(z.note.length > 10, z.id).toBe(true);
    }
    expect(ZERO_POINTS.map((z) => z.id).sort()).toEqual([
      'ai-burn-noise-1', 'ai-lap-noise-1', 'ai-racecraft-0', 'ai-start-0', 'ai-stop-odds-1-0', 'ai-stop-odds-2-0', 'ai-wear-1', 'ai-wear-noise-1', 'car-sum-0', 'slick-wet-1', 'track-wear-1', 'tyre-c3-0',
    ]);
  });

  it('every mean-over zero point names an explicit reference set with a game version and only existing profile ids, and only the car offsets have one', () => {
    const means = ZERO_POINTS.filter((z) => 'meanOver' in z.on);
    expect(means.map((z) => z.key)).toEqual(['car-pace.offset']);
    for (const z of means) {
      if (!('meanOver' in z.on)) continue;
      const set = z.on.meanOver;
      expect(set.version, z.id).toMatch(/^f1-\d+-/);
      expect(set.members.length > 0, z.id).toBe(true);
      expect(new Set(set.members).size, z.id).toBe(set.members.length);
      for (const member of set.members) expect(profileKindOf(member), `${z.id}: ${member}`).toBe(set.kind);
    }
    const cars = means[0]?.on;
    expect(cars !== undefined && 'meanOver' in cars ? [...cars.meanOver.members].sort() : []).toEqual(Object.values(TEAM_IDS).map((t) => `car:${t}`).sort());
  });

  it("for every zero point asParentOf a kind (and car-sum-0 for cars), the entry-keys document gives exactly that zero point as the parent for that kind, never a population profile's learned value of the key", () => {
    for (const z of ZERO_POINTS) {
      const kind: ProfileKind | undefined = 'asParentOf' in z.on ? z.on.asParentOf : 'meanOver' in z.on ? z.on.meanOver.kind : undefined;
      if (kind === undefined) continue;
      expect(parentsOf(z.key)?.get(kind), `${z.key} for ${kind}`).toEqual({ zeroPoint: z.id });
    }
    // and the other way round: every zero-point parent is that kind's zero point of the key
    for (const e of ALL_ENTRIES) {
      for (const [kind, ref] of parentsOf(e.key) ?? []) {
        if (ref === null || !('zeroPoint' in ref)) continue;
        const z = ZERO_POINTS.find((x) => x.id === ref.zeroPoint);
        expect(z?.key, `${e.key}: ${ref.zeroPoint}`).toBe(e.key);
        const on = z?.on;
        expect(on !== undefined && ('asParentOf' in on ? on.asParentOf === kind : 'meanOver' in on && on.meanOver.kind === kind), `${e.key}: ${ref.zeroPoint} for ${kind}`).toBe(true);
      }
    }
  });

  it("every neutral default has a wide spread (the entry's range / 4 or more)", () => {
    for (const e of ALL_ENTRIES) {
      if (e.declared.from.kind !== 'neutral') continue;
      expect(e.declared.spread >= (e.range[1] - e.range[0]) / 4 - 1e-12, `${e.key}: ${e.declared.spread}`).toBe(true);
    }
  });

  it("a file-based default names a field the file's type has", () => {
    const fileEntries = ALL_ENTRIES.filter((e) => 'file' in e.declared);
    expect(fileEntries.length).toBeGreaterThan(0);
    for (const e of fileEntries) {
      const d = e.declared;
      if (!('file' in d)) continue;
      if (d.file === 'track') {
        // a dot path into the track file's type, stepping through the `Known` and `TrackDefault` wrappers (never naming them)
        expect(d.field, e.key).toMatch(/^[A-Za-z]+(\.[A-Za-z]+)*$/);
        expect(d.field.split('.'), e.key).not.toContain('value');
        expect(TRACK_FILES.length).toBeGreaterThan(0);
        // an entry with an `otherwise` reads it where a file lacks the field (R94); any other needs it in every file
        if (d.otherwise === undefined) for (const file of TRACK_FILES) expect(trackField(file, d.field), `${e.key}: track ${String(file.trackId)} ${d.field}`).not.toBe('missing');
      } else {
        for (const file of RATINGS_FILES) for (const [id, driver] of Object.entries(file.drivers)) expect(Object.hasOwn(driver, d.field), `${e.key}: driver ${id}`).toBe(true);
        // the bare name of a `DriverRatings` field
        const RATING_FIELDS = ['overall', 'pace', 'awareness', 'experience', 'racecraft'] as const satisfies readonly (keyof DriverRatings)[];
        expect(RATING_FIELDS, e.key).toContain(d.field);
      }
    }
  });

  it('every entry has an expected value with its source in the entry-keys document, or the note that none is known yet', () => {
    for (const e of LISTED) {
      const cell = DEFAULTS.get(e.key)?.[5];
      expect(cell, `${e.key}: no expected cell`).toBeDefined();
      if (cell === undefined) continue;
      expect(/none known yet/.test(cell) || (/\d/.test(cell) && /\(.+\)/.test(cell)), `${e.key}: ${cell}`).toBe(true);
      if (e.expected !== undefined) expect(cell.startsWith(String(e.expected.value)), `${e.key}: the document's expected value`).toBe(true);
    }
  });

  it("every skeleton (a unit without estimators yet) returns the snapshot's value unrefined", async () => {
    // every entry's key in a population profile and in an each profile, plus a key of no unit
    const values: ProfilesView['values'] = { 'track:3': { 'other-unit.x': pv(9) }, 'driver:ai:9': {} };
    ALL_ENTRIES.forEach((e, i) => {
      const profile = e.holder ?? { track: 'track:3', car: 'car:2', tyre: 'tyre:18', driver: 'driver:ai:9' }[e.type];
      values[profile] = { ...values[profile], [e.key]: pv(i) };
    });
    const view = (profiles: EngineView['profiles']): EngineView => ({ profiles }) as unknown as EngineView;
    const withProfiles = view(known({ snapshot: 'fp', association: { track: 'track:3', car: [], tyre: {}, aiDriver: [], humanDriver: [] }, values }, 1234));
    for (const { unit, entries } of UNIT_ENTRIES) {
      // a unit with estimators has M8's refined calculator, pinned by its own refined tests (C82: ported, not dropped)
      const path = fileURLToPath(new URL(`../../src/${unit}/estimators.ts`, import.meta.url));
      const estimators = (existsSync(path) ? await import(`../../src/${unit}/estimators.ts`) : {}) as Record<string, unknown>; // a failed import fails, never reads as a skeleton
      if (Object.values(estimators).some((v) => Array.isArray(v) && v.length > 0)) continue;
      const module = (await import(`../../src/${unit}/refined.ts`)) as Record<string, unknown>;
      const calc = Object.values(module).find((v): v is QuickCalculator<unknown> => typeof v === 'object' && v !== null && (v as Calculator).id === `${unit}-refined`);
      expect(calc, `${unit}: a calculator ${unit}-refined`).toBeDefined();
      if (calc === undefined) continue;
      expect(calc.kind, unit).toBe('quick');
      expect(calc.reads, `${unit}: reads the profiles, so declares decisions (C39)`).toContain('decisions');
      const own = new Set(entries.map((e) => e.key));
      const byProfile = Object.fromEntries(
        Object.entries(values)
          .map(([profile, v]) => [profile, Object.fromEntries(Object.entries(v).filter(([key]) => own.has(key)))] as const)
          .filter(([, v]) => Object.keys(v).length > 0),
      );
      const out = calc.compute(withProfiles) as { known: boolean; value?: { byProfile: Record<string, Record<string, ProfileValue>> } };
      expect(out, unit).toEqual(known({ byProfile }, 1234));
      // the very values of the snapshot, not copies refined
      for (const [profile, v] of Object.entries(byProfile)) for (const key of Object.keys(v)) expect(out.value?.byProfile[profile]?.[key], `${unit} ${key}`).toBe(values[profile]?.[key]);
      expect(calc.compute(view(unknown('notApplicable'))), `${unit}: without profiles, unknown (C3)`).toEqual(unknown('notApplicable'));
    }
  });

  it('every key in the entry-keys document exists in the catalogue and the other way round (per-setting keys by rule only)', () => {
    const catalogue = LISTED.map((e) => e.key).sort();
    for (const table of [KEYS, DEFAULTS, PARENTS_ROWS]) expect([...table.keys()].sort()).toEqual(catalogue);
    for (const e of LISTED) {
      const [, , owner, type, scope, holder, frames, kind, estimator] = KEYS.get(e.key) ?? [];
      const holderCell = holdersOf(e).map((h) => `\`${h}\``).join(', ') || '–';
      expect([unquote(owner ?? ''), type, scope, holder, frames, kind, unquote(estimator ?? '')], e.key).toEqual([e.owner, e.type, e.scope, holderCell, e.frames ?? '–', String(e.kind), e.estimator]);
      const [, unit, range] = DEFAULTS.get(e.key) ?? [];
      expect([unit, range], e.key).toEqual([e.unit, `[${e.range[0]}, ${e.range[1]}]`]);
    }
  });
});
