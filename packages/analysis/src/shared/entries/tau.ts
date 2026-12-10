// The generated entries (race model Plan 2 P0, P1; math §3.2, §4.2–4.3; R61, R68, R74, R77). From each declared
// entry's `kind`, `between` and conditions it declares:
// - kind 1 (a term with its own level): `<key>.tauRound` and `<key>.tauSession` on every profile of the entry's type
//   (scope `each`, populations included), each parented by its population's same key, so each with a `.tauBetween` on
//   the population (the spread of log τ between profiles; R61);
// - `between` (a parent other than a root): `<key>.tauBetween` on the population;
// - the race-length setting among its conditions (R68): `<key>#<rl>` for the six settings, each a copy of the pooled
//   entry whose parent is the pooled key, declared R76's default (the pooled declared value ± √(spread² + declared
//   raceLengthBetween²), C62a, P1 review fix 1), with, for kind 1, its own round and session τ (R74); and one
//   `<key>.raceLengthBetween` on the population. The pooled key keeps its own τs (R77). A rate entry's (unit `perLap` or
//   `count`) setting levels live on the log-rate (R43): its `raceLengthBetween` is in logs, and its settings' declared
//   spread is widened on the log-rate, value · √((spread / value)² + between²) = √(spread² + (value · between)²)
//   (supervisor ruling on M7a implement round 1's Q2).
// A driver population entry is held by the AI driver population and driver defaults (`holders`; review K9, N3) when the
// entry acts on both kinds of frames, by the AI driver population alone when the game makes it AI-only. No `.ai` or
// `.human` suffix: the holding population says which. The generator makes no entry the unit already declares by name
// (`session-levels.base.tauRound`, `.tauSession`; review J6). Every generated value is declared neutral (ruling F8 Q6),
// a wide prior, learned; a generated spread is kind 3, a deferred entry's 'deferred' (R31, R57).
import { isPerRaceLength, known, RACE_LENGTHS, type EntryDeclaration, type EntryKey, type ProfileId } from '@pitwall/domain';
import type { Neutral, NeutralValues } from './neutral.ts';

/** A level's τ suffix, and the between-profiles spread's. */
export const TAU_SUFFIXES = { round: 'tauRound', session: 'tauSession', between: 'tauBetween' } as const;
/** The suffix of a per-setting key's spread around its pooled value (R68). */
export const RACE_LENGTH_BETWEEN = 'raceLengthBetween';

/** A generated spread's key: a τ, a τ's between spread or a race-length spread. */
const GENERATED = /\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/;

/** The population profile holding a non-driver type's population entries. */
const POPULATION_OF: Readonly<Record<'track' | 'car' | 'tyre', ProfileId>> = { track: 'track:population', car: 'car:population', tyre: 'tyre:population' };

/** A number without float noise (`0.00125` rather than `0.0012500000000000002`). */
const tidy = (x: number): number => Number(x.toPrecision(6));

/** Where a population entry generated from `entry` lives: its type's population; a driver entry's by its frames. */
function holding(entry: EntryDeclaration): Pick<EntryDeclaration, 'holder' | 'holders' | 'frames'> {
  if (entry.type !== 'driver') return { holder: POPULATION_OF[entry.type] };
  if (entry.frames === 'both') return { holder: 'driver:ai-population', holders: ['driver:ai-population', 'driver:defaults'], frames: 'both' };
  if (entry.frames === 'ai') return { holder: 'driver:ai-population', frames: 'ai' };
  throw new Error(`${entry.key}: a driver entry on human frames only has no rule for its population entries`);
}

/** An each-entry's frames: its entry's (driver entries only). */
const framesOf = (entry: EntryDeclaration): Pick<EntryDeclaration, 'frames'> => (entry.frames === undefined ? {} : { frames: entry.frames });

type Prior = { range: readonly [number, number]; value: number };

/** A spread in the entry's own unit: [0, half its range], a quarter of that ± itself. */
const ownUnitPrior = (entry: EntryDeclaration): Prior => {
  const half = tidy((entry.range[1] - entry.range[0]) / 2);
  return { range: [0, half], value: tidy(half / 4) };
};
/** A spread in logs (a level's τ of an entry fitted in logs, or of a positive value): up to 1, 0.25 ± 0.25. */
const LOG_PRIOR: Prior = { range: [0, 1], value: 0.25 };
/** The spread of log τ between profiles: up to 2, 0.5 ± 0.5. */
const LOG_TAU_PRIOR: Prior = { range: [0, 2], value: 0.5 };

type SpreadOptions = { unit: EntryDeclaration['unit']; prior: Prior; scope: 'each' | 'population'; between: boolean; what: string };

/** One generated spread entry of `entry`. */
function spreadEntry(entry: EntryDeclaration, key: EntryKey, o: SpreadOptions): EntryDeclaration {
  return {
    key,
    type: entry.type,
    owner: entry.owner,
    estimator: entry.estimator,
    unit: o.unit,
    range: o.prior.range,
    scope: o.scope,
    ...(o.scope === 'each' ? framesOf(entry) : holding(entry)),
    declared: {
      value: known(o.prior.value, 0),
      spread: o.prior.value,
      from: { kind: 'neutral', note: `a wide prior of its own (math §4.3): ${o.what} of ${entry.key}; learned by ${entry.estimator}` },
    },
    // a deferred value's spreads keep their declared defaults too (R31, R57; ruling on P1's Q2)
    kind: entry.kind === 'deferred' ? 'deferred' : 3,
    between: o.between,
    teaches: entry.teaches,
    conditions: [],
  };
}

/** `<key>.tauBetween` of `entry`: how profiles of one kind differ around their parent; for a τ, in logs. */
const tauBetweenOf = (entry: EntryDeclaration, ofTau: boolean): EntryDeclaration =>
  spreadEntry(entry, `${entry.key}.${TAU_SUFFIXES.between}`, {
    unit: ofTau ? 'dimensionless' : entry.unit,
    prior: ofTau ? LOG_TAU_PRIOR : ownUnitPrior(entry),
    scope: 'population',
    between: false,
    what: ofTau ? 'the spread of log τ between profiles' : 'how profiles of one kind differ around their parent',
  });

/** A kind-1 entry's round and session τ on every profile of its type, each followed by its between spread (R61). */
function levelTaus(entry: EntryDeclaration, declared: ReadonlySet<EntryKey>): EntryDeclaration[] {
  if (entry.kind !== 1) return [];
  const unit = entry.levelUnit ?? entry.unit;
  const prior = entry.levelUnit === 'dimensionless' ? LOG_PRIOR : ownUnitPrior(entry);
  return (['round', 'session'] as const).flatMap((level) => {
    const key = `${entry.key}.${TAU_SUFFIXES[level]}`;
    if (declared.has(key)) return [];
    const tau = spreadEntry(entry, key, { unit, prior, scope: 'each', between: true, what: `the spread of its ${level} level (τ, a Student-t scale)` });
    return [tau, tauBetweenOf(tau, true)];
  });
}

/** A declared default with another spread, its `from` of the same kind with another note. */
const widened = <D extends EntryDeclaration['declared']>(d: D, spread: number, note: string): D => ({ ...d, spread, from: { ...d.from, note } });

/** Whether `entry` is a rate (events per lap or a count): its setting levels on the log-rate (R43). */
export const isRateEntry = (entry: Pick<EntryDeclaration, 'unit'>): boolean => entry.unit === 'perLap' || entry.unit === 'count';

/**
 * A pooled spread widened by a race-length spread `between` (R76): √(spread² + between²); for a rate on the log-rate,
 * √(spread² + (value · between)²) (logSd = spread / value, R43).
 */
export const widenedBySetting = (rate: boolean, value: number | null, spread: number, between: number): number => {
  if (!rate) return Math.hypot(spread, between);
  if (value === null) throw new Error('a rate entry widened on the log-rate needs its declared value');
  return Math.hypot(spread, value * between);
};

/** The per-setting values of `entry` (R68, R74) and its race-length spread. */
function perSetting(entry: EntryDeclaration, declared: ReadonlySet<EntryKey>): EntryDeclaration[] {
  if (!isPerRaceLength(entry)) return [];
  const { expected: _expected, ...pooled } = entry;
  const rate = isRateEntry(entry);
  const spread = spreadEntry(entry, `${entry.key}.${RACE_LENGTH_BETWEEN}`, {
    unit: rate ? 'dimensionless' : entry.unit,
    prior: rate ? LOG_PRIOR : ownUnitPrior(entry),
    scope: 'population',
    between: false,
    what: rate ? 'how a race-length setting’s log-rate differs around the pooled one (R43)' : 'how a race-length setting’s value differs around the pooled value',
  });
  // R76 at declaration time (C62a; math §4.3): the pooled declared value, its spread widened by the declared
  // raceLengthBetween, √(spread² + between²), a rate's on the log-rate; resolution then reads no parent (P1 review fix 1).
  const value = 'value' in entry.declared && entry.declared.value.known ? entry.declared.value.value : null;
  const settingDeclared = widened(
    entry.declared,
    widenedBySetting(rate, value, entry.declared.spread, spread.declared.spread),
    `${entry.key}'s declared default (${entry.declared.from.note}), widened by its declared ${RACE_LENGTH_BETWEEN}${rate ? ' on the log-rate' : ''} (R76)`,
  );
  const copies = RACE_LENGTHS.flatMap((rl): EntryDeclaration[] => {
    const copy: EntryDeclaration = {
      ...pooled,
      key: `${entry.key}#${rl}`,
      between: false,
      conditions: entry.conditions.filter((c) => c !== 'raceLength'),
      declared: settingDeclared,
    };
    return [copy, ...levelTaus(copy, declared)];
  });
  return [...copies, spread];
}

/** The file layer's suffixes (R85): the learned correction of a committed file's statements and the filed tracks' spread. */
export const FILE_LAYER_SUFFIXES = { correction: 'fileCorrection', between: 'fileTauBetween' } as const;

/** A file layer's key. */
const FILE_LAYER = /\.(fileCorrection|fileTauBetween)$/;

/** Whether `entry`'s declared default comes per track from the track file (R85's file layer). */
export const isTrackFiled = (entry: Pick<EntryDeclaration, 'type' | 'declared'>): boolean =>
  entry.type === 'track' && 'file' in entry.declared && entry.declared.file === 'track';

/**
 * R85's file layer of a track-file-defaulted entry (run5 revision §3; glossary "parent"; C62b), on `track:population`:
 * `<key>.fileCorrection` (kind 3, a learned correction of the file's statements: a factor, 1 ± 0.375 in [0.5, 2]; a
 * share's an added log-odds, 0 ± 1.5 in [−3, 3]; neutral, its spread the range / 4) and `<key>.fileTauBetween` (the filed tracks' spread around
 * their corrected file value, declared and ranged as the entry's `tauBetween`).
 */
function fileLayer(entry: EntryDeclaration): EntryDeclaration[] {
  if (!isTrackFiled(entry)) return [];
  const share = entry.unit === 'share';
  const range: readonly [number, number] = share ? [-3, 3] : [0.5, 2];
  const correction: EntryDeclaration = {
    key: `${entry.key}.${FILE_LAYER_SUFFIXES.correction}`,
    type: entry.type,
    owner: entry.owner,
    estimator: entry.estimator,
    unit: share ? 'logOdds' : 'factor',
    range,
    scope: 'population',
    ...holding(entry),
    declared: {
      value: known(share ? 0 : 1, 0),
      // the catalogue's minimum neutral spread: the range / 4 (supervisor ruling 2026-12-10)
      spread: (range[1] - range[0]) / 4,
      from: {
        kind: 'neutral',
        note: `a learned correction of the track files' ${entry.key} (R85): ${share ? 'an added log-odds, 0' : 'a factor, 1×'} (neutral); learned by ${entry.estimator}`,
      },
    },
    kind: entry.kind === 'deferred' ? 'deferred' : 3,
    between: false,
    teaches: entry.teaches,
    conditions: [],
  };
  const between = tauBetweenOf(entry, false);
  const fileBetween: EntryDeclaration = {
    ...between,
    key: `${entry.key}.${FILE_LAYER_SUFFIXES.between}`,
    declared: widened(
      between.declared,
      between.declared.spread,
      `a wide prior of its own (math §4.3): the spread of filed tracks around their corrected file value of ${entry.key} (R85); learned by ${entry.estimator}`,
    ),
  };
  return [correction, fileBetween];
}

/** The entries generated from `entry`; `declared`: the keys its unit declares by name, never generated. */
export function generatedOf(entry: EntryDeclaration, declared: ReadonlySet<EntryKey> = new Set()): EntryDeclaration[] {
  const between = entry.between && !declared.has(`${entry.key}.${TAU_SUFFIXES.between}`) ? [tauBetweenOf(entry, false)] : [];
  return [...levelTaus(entry, declared), ...between, ...fileLayer(entry), ...perSetting(entry, declared)];
}

/** `entries` each followed by its generated entries: what a unit declares (C62a). */
export const withTau = (entries: readonly EntryDeclaration[]): readonly EntryDeclaration[] => {
  const declared = new Set(entries.map((e) => e.key));
  return entries.flatMap((entry) => [entry, ...generatedOf(entry, declared)]);
};

/** Whether `key` is a generated spread's (a τ, a τ's between spread or a race-length spread). */
export const isGeneratedSpread = (key: EntryKey): boolean => GENERATED.test(key);

/**
 * A unit's neutral starts: its own entries' as given; every generated spread's from its declared prior (already
 * neutral); a per-setting value's R76's, as its declared default is: the pooled key's, its spread widened by the
 * declared `<key>.raceLengthBetween` (√(spread² + between²)).
 */
export function neutralWithTau(entries: readonly EntryDeclaration[], own: NeutralValues): NeutralValues {
  const out: Record<EntryKey, Neutral> = {};
  const byKey = new Map(entries.map((e) => [e.key, e]));
  for (const e of entries) {
    if (Object.hasOwn(own, e.key)) continue;
    if (isGeneratedSpread(e.key) || FILE_LAYER.test(e.key)) {
      if ('value' in e.declared && e.declared.value.known) out[e.key] = { value: e.declared.value.value, spread: e.declared.spread, note: 'its declared prior (neutral)' };
      continue;
    }
    const hash = e.key.indexOf('#');
    if (hash === -1) continue;
    const key = e.key.slice(0, hash);
    const pooled = own[key];
    if (pooled === undefined) continue;
    const between = byKey.get(`${key}.${RACE_LENGTH_BETWEEN}`)?.declared.spread;
    const rate = isRateEntry(byKey.get(key) ?? e);
    out[e.key] = !('value' in pooled) || between === undefined
      ? pooled
      : {
          value: pooled.value,
          spread: widenedBySetting(rate, pooled.value, pooled.spread, between),
          note: `${key}'s neutral start, widened by its declared ${RACE_LENGTH_BETWEEN}${rate ? ' on the log-rate' : ''} (R76)`,
        };
  }
  return { ...out, ...own };
}
