// Builders and cases shared by the garage gallery and its tests (test-phase file: the implementer does not edit it).
// The sample is the approved mockups' (docs/design/race-model/gen.mjs): Suzuka (track 13), a league race on 20 Nov,
// L23/53; our car Mercedes #12 (Kuhnlein), teammate #63 Asymetrisch, Ferrari #16 DR, two guests unassigned (Williams #55,
// McLaren #81). Entry keys from the mockups; every number illustrative.
//
// `ProfilesSessions` (core topic `profiles.sessions`, supervisor commit eb53fcdd): every stored session, newest first,
// with its final association (C62c), as the learn tab's session list and the stored tab need it.
import type {
  CarOverview, MachineSpans, ProfilesAssociation, ProfilesList, ProfilesPreview, ProfilesPreviewRun, ProfilesSession, ProfilesSessions,
  ProfilesValues,
} from '@pitwall/contracts';
import { carId, known, LEARN_HYPER_DEFAULTS, toSessionTime, unknown } from '@pitwall/domain';
import type {
  Association, EntryDeclaration, EntryKey, EntryUnit, LearnHyper, ProfileId, ProfileType, ProfileValue, SessionRef, ValueRef,
} from '@pitwall/domain';
import type { GalleryEntry } from '../../kit/gallery-types.ts';
import type { widget } from './widget.ts';

// ---------------------------------------------------------------- profiles

export const SUZUKA = 13;
export const TEXAS = 15;
export const MONZA = 11;

/** The persons, the AI drivers and the root, by id. */
export const ID = {
  defaults: 'driver:defaults',
  aiPopulation: 'driver:ai-population',
  asym: 'driver:person:asymetrisch',
  dr: 'driver:person:dr',
  kuh: 'driver:person:kuhnlein',
  trackPopulation: 'track:population',
  suzuka: `track:${SUZUKA}`,
  texas: `track:${TEXAS}`,
  carPopulation: 'car:population',
  tyrePopulation: 'tyre:population',
} as const satisfies Record<string, ProfileId>;

/** The AI drivers of the sample; `driver:ai:<index>`. */
export const AI = ['Albon', 'Alonso', 'Antonelli', 'Bearman', 'Bortoleto', 'Colapinto', 'Gasly', 'Hadjar', 'Hamilton', 'Hülkenberg', 'Lawson', 'Leclerc', 'Norris', 'Ocon', 'Piastri', 'Russell', 'Sainz', 'Stroll', 'Tsunoda', 'Verstappen'] as const;
export const ai = (name: (typeof AI)[number]): ProfileId => `driver:ai:${AI.indexOf(name)}`;
export const VER = ai('Verstappen');

/** The teams of the F1 25 grid by team id (kit `teamName`'s order). */
export const TEAMS = ['Mercedes', 'Ferrari', 'Red Bull', 'Williams', 'Aston Martin', 'Alpine', 'RB', 'Haas', 'McLaren', 'Sauber'] as const;
export const car = (team: number): ProfileId => `car:${team}`;
/** The slicks and the wets of the sample by game id. */
export const TYRES = [[20, 'C1'], [19, 'C2'], [18, 'C3'], [7, 'inter'], [8, 'wet']] as const;
export const tyre = (compound: number): ProfileId => `tyre:${compound}`;

type Listed = ProfilesList['profiles'][number];
const listed = (id: ProfileId, type: ProfileType, name: string, stale = 0, createdBy: Listed['createdBy'] = 'pitwall'): Listed => ({ id, type, name, createdBy, stale });

export const list: ProfilesList = {
  profiles: [
    listed(ID.trackPopulation, 'track', 'track population'),
    listed(ID.suzuka, 'track', 'Suzuka'),
    listed(ID.texas, 'track', 'Texas', 3),
    listed(ID.carPopulation, 'car', 'car population'),
    ...TEAMS.map((t, i) => listed(car(i), 'car', t)),
    listed(ID.tyrePopulation, 'tyre', 'tyre population'),
    ...TYRES.map(([id, n]) => listed(tyre(id), 'tyre', n)),
    listed(ID.defaults, 'driver', 'driver defaults'),
    listed(ID.asym, 'driver', 'Asymetrisch', 0, 'user'),
    listed(ID.dr, 'driver', 'DR', 2, 'user'),
    listed(ID.kuh, 'driver', 'Kuhnlein', 0, 'user'),
    listed(ID.aiPopulation, 'driver', 'AI population'),
    ...AI.map((n) => listed(ai(n), 'driver', n, n === 'Verstappen' ? 1 : 0)),
  ],
};

/** The name `profiles.list` gives a profile. */
export const nameOf = (id: ProfileId): string => list.profiles.find((p) => p.id === id)?.name ?? id;

// ---------------------------------------------------------------- entries and values

type Declared = EntryDeclaration['declared'];
const neutral = (value: number, spread: number): Declared => ({ value: known(value, toSessionTime(0)), spread, from: { kind: 'neutral', note: 'neutral' } });
const research = (value: number, spread: number, note: string): Declared => ({ value: known(value, toSessionTime(0)), spread, from: { kind: 'research', note } });

function decl(key: EntryKey, type: ProfileType, unit: EntryUnit, declared: Declared): EntryDeclaration {
  return {
    key, type, owner: key.split('.')[0] ?? key, estimator: key.split('.')[0] ?? key, unit, range: [-1e9, 1e9], scope: 'each',
    ...(type === 'driver' ? { frames: 'both' as const } : {}),
    declared, kind: 1, between: true, teaches: ['practice', 'qualifying', 'race'], conditions: [],
  };
}

/** The entry keys of the sample. */
export const KEY = {
  offset: 'driver-pace.offset',
  raceMode: 'driver-pace.raceMode',
  burn: 'fuel.burnFactor',
  imperfectionScale: 'imperfection.scale',
  imperfectionShape: 'imperfection.shape',
  ratingsPace: 'ratings.pace',
  wear: 'wear-factors.driver',
  laneGreen: 'pit-loss.laneMs.green',
  laneVsc: 'pit-loss.laneMs.vsc',
  inLapShare: 'pit-loss.inLapShare',
  carOffset: 'car-pace.offset',
  warmup: 'tyre-warmup.lap1',
} as const;

export const entries: EntryDeclaration[] = [
  decl(KEY.offset, 'driver', 'pctLap', neutral(0, 0.0015)),
  decl(KEY.raceMode, 'driver', 'pctLap', neutral(0, 0.004)),
  decl(KEY.burn, 'driver', 'factor', neutral(1, 0.04)),
  decl(KEY.imperfectionScale, 'driver', 'ms', research(300, 80, 'research 23 §4')),
  decl(KEY.imperfectionShape, 'driver', 'dimensionless', research(1.6, 0.6, 'research 23 §4')),
  { ...decl(KEY.ratingsPace, 'driver', 'points', neutral(0, 0)), kind: 3, declared: { file: 'ratings', field: 'pace', spread: 0, from: { kind: 'file', note: 'ratings file' } } },
  decl(KEY.wear, 'driver', 'factor', neutral(1, 0.05)),
  decl(KEY.laneGreen, 'track', 'ms', { file: 'track', field: 'pitLossMs.green', spread: 4000, from: { kind: 'file', note: 'track file' } }),
  decl(KEY.laneVsc, 'track', 'ms', { file: 'track', field: 'pitLossMs.vsc', spread: 9000, from: { kind: 'file', note: 'track file' } }),
  { ...decl(KEY.inLapShare, 'track', 'share', { file: 'track', field: 'inLapShare', spread: 0.1, from: { kind: 'file', note: 'track file' } }), kind: 3 },
  decl(KEY.carOffset, 'car', 'pctLap', neutral(0, 0.008)),
  decl(KEY.warmup, 'tyre', 'ms', neutral(600, 150)),
];

/** A stored session of the sample. */
export const sref = (name: string): SessionRef => ({ sessionUid: name, weekendId: name.split('-')[0] ?? name });
export const S = {
  suzukaR: sref('suzuka-r'),
  suzukaQ: sref('suzuka-q'),
  suzukaFp: sref('suzuka-fp'),
  texasR: sref('texas-r'),
  texasQ: sref('texas-q'),
  monzaR: sref('monza-r'),
} as const;

type Resolved = ProfilesValues['byProfile'][ProfileId][EntryKey];
type Extra = { own?: number; df?: number; stale?: boolean; sensitivities?: Record<ValueRef, number> };

/** A learned value: `sessions` sessions, learned 18 Nov under the default hyperparameters. */
function learned(value: number, total: number, sessions: readonly SessionRef[], x: Extra = {}): Resolved {
  return {
    value: known(value, toSessionTime(0)), total, own: x.own ?? total * 0.7, df: x.df ?? sessions.length - 1, spreadKind: 'parameter',
    sensitivities: x.sensitivities ?? {},
    source: {
      kind: 'learned', sessions: sessions.map((ref, i) => ({ ref, stats: `stats-${i}` })), used: {}, hyper: LEARN_HYPER_DEFAULTS,
      against: 'car-sum-0@f1-25-teams', gameVersion: '1.12', estimatorVersion: 2, learnedAt: '2026-11-18T21:40:00Z',
    },
    stale: x.stale ?? false, resolvedFrom: 'learned',
  };
}
function declared(value: number, total: number, from: string): Resolved {
  return { value: known(value, toSessionTime(0)), total, own: total, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from }, stale: false, resolvedFrom: 'declared' };
}
function overridden(value: number, total: number, note: string): Resolved {
  return { value: known(value, toSessionTime(0)), total, own: total, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'override', note }, stale: false, resolvedFrom: 'override' };
}
function notApplicable(from: string): Resolved {
  return { value: unknown('notApplicable'), total: 0, own: 0, df: 0, spreadKind: 'parameter', sensitivities: {}, source: { kind: 'declared', from }, stale: false, resolvedFrom: 'declared' };
}

const NINE = [S.texasR, S.texasQ, S.monzaR, S.suzukaQ, S.suzukaFp, S.texasQ, S.monzaR, S.texasR, S.suzukaFp];
/** The sensitivities of Verstappen's offset (the provenance lines' `rating-slope.qualifying ×+7.0`, `car-pace.offset ×−1.00`). */
export const VER_SENS: Record<ValueRef, number> = { [`${ID.aiPopulation}|rating-slope.qualifying`]: 7, [`${car(2)}|${KEY.carOffset}`]: -1 };

export const values: ProfilesValues = {
  entries,
  byProfile: {
    [ID.defaults]: {
      [KEY.offset]: declared(0, 0.0015, 'neutral'),
      [KEY.burn]: declared(1, 0.04, 'neutral'),
      [KEY.imperfectionScale]: learned(300, 40, NINE),
      [KEY.imperfectionShape]: declared(1.6, 0.6, 'research 23 §4'),
      [KEY.ratingsPace]: notApplicable('ratings file'),
      [KEY.wear]: learned(1.04, 0.05, NINE),
    },
    [VER]: {
      [KEY.offset]: learned(-0.00412, 0.00118, NINE, { own: 0.00081, df: 8, sensitivities: VER_SENS }),
      [KEY.raceMode]: learned(0.0064, 0.0021, NINE.slice(0, 6)),
      [KEY.burn]: declared(1, 0.04, 'neutral'),
      [KEY.imperfectionShape]: declared(1.6, 0.6, 'research 23 §4'),
      [KEY.ratingsPace]: declared(97, 0, 'ratings file'),
      [KEY.wear]: learned(0.96, 0.04, NINE.slice(0, 7), { stale: true }),
    },
    [ID.dr]: {
      [KEY.offset]: learned(0.0018, 0.0025, NINE.slice(0, 4), { stale: true }),
      [KEY.burn]: overridden(1.03, 0.02, 'league lobby: fuel ×1.03'),
      [KEY.imperfectionScale]: learned(340, 80, NINE.slice(0, 4)),
      [KEY.ratingsPace]: notApplicable('ratings file'),
    },
    [ID.suzuka]: {
      [KEY.inLapShare]: declared(0.38, 0.1, 'track file'),
      [KEY.laneGreen]: learned(20_900, 600, NINE.slice(0, 3)),
      [KEY.laneVsc]: overridden(15_100, 2_600, 'measured by hand, 18 Nov'),
    },
  },
};

// ---------------------------------------------------------------- a per-setting entry's copies (Task M9b, Q6 A)

/**
 * `driver-pace.raceMode` as a per-setting entry (R68: the race-length condition), with the six copies
 * `driver-pace.raceMode#<rl>` the entry generator declares (its conditions without the race-length one). Driver defaults
 * hold the shared value and every copy: `#short` learned with data of its own, `#long` overridden, `#medium` learned
 * without data of its own (`noData`), `#veryShort`, `#mediumLong`, `#full` declared. The garage shows the shared row
 * and, under it, `#short` and `#long` only.
 */
export const PER_SETTING = { key: KEY.raceMode, shown: ['short', 'long'], hidden: ['veryShort', 'medium', 'mediumLong', 'full'] } as const;
const RL = ['veryShort', 'short', 'medium', 'mediumLong', 'long', 'full'] as const;
export const copyKey = (rl: (typeof RL)[number]): EntryKey => `${KEY.raceMode}#${rl}`;

const perSettingEntries: EntryDeclaration[] = entries.flatMap((e) => {
  if (e.key !== KEY.raceMode) return [e];
  const shared: EntryDeclaration = { ...e, conditions: ['raceLength'] };
  return [shared, ...RL.map((rl): EntryDeclaration => ({ ...e, key: copyKey(rl), between: false, declared: neutral(0, 0.0045) }))];
});
const noData = (v: Resolved): Resolved => (v.source.kind === 'learned' ? { ...v, source: { ...v.source, noData: true } } : v);

export const valuesWithCopies: ProfilesValues = {
  entries: perSettingEntries,
  byProfile: {
    ...values.byProfile,
    [ID.defaults]: {
      ...values.byProfile[ID.defaults],
      [KEY.raceMode]: learned(0.0051, 0.0019, NINE),
      [copyKey('veryShort')]: declared(0, 0.0045, 'neutral'),
      [copyKey('short')]: learned(0.0072, 0.0026, NINE.slice(0, 3)),
      [copyKey('medium')]: noData(learned(0.0051, 0.0045, [])),
      [copyKey('mediumLong')]: declared(0, 0.0045, 'neutral'),
      [copyKey('long')]: overridden(0.004, 0.002, 'league: long races'),
      [copyKey('full')]: declared(0, 0.0045, 'neutral'),
    },
  },
};

// ---------------------------------------------------------------- the learning run

const pv = (value: number, total: number, kind: 'learned' | 'declared' = 'learned'): ProfileValue => {
  const { resolvedFrom: _, ...v } = kind === 'learned' ? learned(value, total, NINE) : declared(value, total, 'neutral');
  return v;
};
type SummaryRow = ProfilesPreviewRun['summary'][number];
const row = (profile: ProfileId, type: ProfileType, moved: number, key: EntryKey, previous: ProfileValue, next: ProfileValue, dSigma: number, fresh: boolean, stale = false): SummaryRow => ({
  profile, type, moved, largest: { key, previous, next, dSigma }, fresh, stale,
});

/** The run's summary (learning-run.html): the Suzuka round's sessions new; Leclerc and Texas only one race older. */
export const SUMMARY: SummaryRow[] = [
  row(ID.dr, 'driver', 6, KEY.offset, pv(0.0024, 0.0014), pv(0.0037, 0.0012), 0.9, true),
  row(ID.asym, 'driver', 5, 'pit-stop.driverLevelOdds.1', pv(0, 2, 'declared'), pv(1.4, 0.8), 0.7, true),
  row(ai('Tsunoda'), 'driver', 3, KEY.offset, pv(0.0031, 0.0009), pv(0.0043, 0.0008), 1.3, true),
  row(ai('Colapinto'), 'driver', 2, 'incident-rates.bigMistake', pv(0.008, 0.004), pv(0.014, 0.004), 1.5, true),
  row(ai('Leclerc'), 'driver', 1, KEY.offset, pv(-0.0008, 0.0006), pv(-0.0007, 0.0006), 0.2, false),
  row(car(3), 'car', 1, KEY.carOffset, pv(0.0014, 0.0007), pv(0.0005, 0.0006), 1.3, true),
  row(car(5), 'car', 1, KEY.carOffset, pv(0.0031, 0.0008), pv(0.0026, 0.0007), 0.6, true),
  row(ID.suzuka, 'track', 7, KEY.laneGreen, pv(17_900, 4_000, 'declared'), pv(19_600, 600), 0.4, true),
  row(ID.texas, 'track', 2, 'track-evolution.evolution', pv(-0.0002, 0.00006), pv(-0.00019, 0.00006), 0.2, false, true),
  row(tyre(19), 'tyre', 2, KEY.warmup, pv(620, 150), pv(810, 110), 1.3, true),
];

/** DR's drill-down (learning-preview.html): per session its own offset, one excluded, others skipped with their reason. */
export const DR_PREVIEW: ProfilesPreviewRun['profiles'][ProfileId] = {
  perSession: [
    { session: S.texasR, own: { [KEY.offset]: 0.0021, [KEY.burn]: 1.0 } },
    { session: S.texasQ, own: { [KEY.offset]: 0.0008, [KEY.burn]: null } },
    { session: S.monzaR, own: { [KEY.offset]: 0.0112, [KEY.burn]: 1.02 }, skipped: 'excluded' },
    { session: S.suzukaR, own: {}, skipped: 'openRound' },
    { session: S.suzukaFp, own: {}, skipped: 'notDriven' },
  ],
  previous: { [KEY.offset]: pv(0.0024, 0.0014), [KEY.burn]: pv(0.99, 0.03), [KEY.imperfectionShape]: pv(1.6, 0.6, 'declared') },
  next: { [KEY.offset]: pv(0.0037, 0.0012), [KEY.burn]: pv(1.01, 0.02), [KEY.imperfectionShape]: pv(1.45, 0.4) },
};

export const HYPER: LearnHyper = { halfLifeAiDays: 365, halfLifeHumanDays: 90, nu: 4 };

export const RUN: ProfilesPreviewRun = {
  fingerprint: 'run-fp-1',
  hyper: HYPER,
  ranAt: '2026-11-20T21:44:00Z',
  durationMs: 112_000,
  sessions: { used: [S.texasR, S.texasQ, S.monzaR, S.suzukaQ, S.suzukaFp], chosen: 6, fresh: [S.suzukaQ, S.suzukaFp] },
  summary: SUMMARY,
  profiles: { [ID.dr]: DR_PREVIEW },
};

/** A run in progress (learning-run.html "a run in progress"): measure 2/3, estimate 0/22. */
export const RUNNING: ProfilesPreviewRun = {
  ...RUN,
  fingerprint: 'run-fp-2',
  progress: { rebuilt: 0, toRebuild: 0, measured: 2, toMeasure: 3, estimated: 0, toEstimate: 22 },
  summary: [],
  profiles: {},
};

// ---------------------------------------------------------------- the running session (association.html)

type Seat = { n: number; team: number; ai?: (typeof AI)[number]; human?: ProfileId | null };
/** The grid by slot (car id = index): race number, team, AI driver, person (`null`: a human slot unassigned). */
export const GRID: Seat[] = [
  { n: 1, team: 2, ai: 'Verstappen' }, { n: 22, team: 2, ai: 'Tsunoda' },
  { n: 12, team: 0, human: ID.kuh }, { n: 63, team: 0, human: ID.asym },
  { n: 16, team: 1, human: ID.dr }, { n: 44, team: 1, ai: 'Hamilton' },
  { n: 4, team: 8, ai: 'Norris' }, { n: 81, team: 8, human: null },
  { n: 23, team: 3, ai: 'Albon' }, { n: 55, team: 3, human: null },
  { n: 14, team: 4, ai: 'Alonso' }, { n: 18, team: 4, ai: 'Stroll' },
  { n: 10, team: 5, ai: 'Gasly' }, { n: 43, team: 5, ai: 'Colapinto' },
  { n: 6, team: 6, ai: 'Hadjar' }, { n: 30, team: 6, ai: 'Lawson' },
  { n: 31, team: 7, ai: 'Ocon' }, { n: 87, team: 7, ai: 'Bearman' },
  { n: 27, team: 9, ai: 'Hülkenberg' }, { n: 5, team: 9, ai: 'Bortoleto' },
];
/** Slots of the sample. */
export const SLOT = { kuh: 2, asym: 3, dr: 4, mcl81: 7, wil55: 9, ver: 0 } as const;
export const isHuman = (s: Seat): boolean => s.human !== undefined;

export const ASSOCIATION: Association = {
  track: ID.suzuka,
  car: GRID.map((s) => car(s.team)),
  tyre: Object.fromEntries(TYRES.map(([id]) => [id, tyre(id)])),
  aiDriver: GRID.map((s) => (s.ai === undefined ? null : ai(s.ai))),
  humanDriver: GRID.map((s) => s.human ?? null),
};
export const association: ProfilesAssociation = { association: ASSOCIATION, unassigned: 2 };

export function overview(slot: number): CarOverview {
  const s = GRID[slot];
  if (s === undefined) throw new Error(`no slot ${slot}`);
  return {
    id: carId(slot),
    identity: {
      name: s.ai ?? nameOf(s.human ?? ''), teamId: s.team, raceNumber: s.n, nationality: 0, driverId: slot, networkId: isHuman(s) ? slot : 255,
      myTeam: false, platform: 0, telemetryPublic: true, visibility: 'public',
    },
    timing: {} as CarOverview['timing'],
    tyres: { actualCompound: 'C3', visualCompound: 'medium', age: 10 },
    updatedAt: {},
  };
}
export const cars: CarOverview[] = GRID.map((_, i) => overview(i));

/** The car-driver sub-machine's open spans: each human slot `human`, each other `ai`. */
export const driverSpans = (kindOf: (slot: number) => 'ai' | 'human' = (i) => (isHuman(GRID[i] as Seat) ? 'human' : 'ai')): MachineSpans => ({
  open: GRID.map((_, i) => ({ machine: 'car-driver', id: i, carId: carId(i), kind: kindOf(i), start: toSessionTime(10), confirmed: true, detail: undefined, startFrame: 100 })),
});

// ---------------------------------------------------------------- the stored sessions (association-correction.html)

function stored(ref: SessionRef, kind: ProfilesSession['kind'], trackId: number, startedAt: string, x: Partial<ProfilesSession> = {}): ProfilesSession {
  return {
    ref, kind, trackId, startedAt, open: false,
    association: { ...ASSOCIATION, track: `track:${trackId}` },
    corrections: [], unassigned: 0,
    slots: GRID.map((s, i) => ({ carId: carId(i), teamId: s.team, raceNumber: s.n, humanLaps: isHuman(s) ? 56 : 0, aiLaps: isHuman(s) ? 0 : 56 })),
    stale: [],
    ...x,
  };
}

/** The Texas race: Ferrari #16 corrected from unassigned to DR; McLaren #81 a guest handed to AI (Piastri) at L31. */
export const TEXAS_R: ProfilesSession = stored(S.texasR, 'race', TEXAS, '2026-11-18T19:00:00Z', {
  association: {
    ...ASSOCIATION, track: ID.texas,
    aiDriver: ASSOCIATION.aiDriver.map((p, i) => (i === SLOT.mcl81 ? ai('Piastri') : p)),
  },
  corrections: [{ kind: 'humanDriver', car: carId(SLOT.dr) }],
  unassigned: 2,
  slots: GRID.map((s, i) => ({
    carId: carId(i), teamId: s.team, raceNumber: s.n,
    humanLaps: i === SLOT.mcl81 ? 30 : isHuman(s) ? 56 : 0,
    aiLaps: i === SLOT.mcl81 ? 26 : isHuman(s) ? 0 : 56,
  })),
  stale: [{ profile: ID.dr, count: 4 }, { profile: ID.defaults, count: 6 }],
});

export const storedSessions: ProfilesSessions = {
  sessions: [
    stored(S.suzukaR, 'race', SUZUKA, '2026-11-20T19:00:00Z', { open: true }),
    stored(S.suzukaQ, 'qualifying', SUZUKA, '2026-11-20T18:00:00Z', { unassigned: 2 }),
    stored(S.suzukaFp, 'practice', SUZUKA, '2026-11-19T18:00:00Z', { unassigned: 1 }),
    TEXAS_R,
    stored(S.texasQ, 'qualifying', TEXAS, '2026-11-18T18:00:00Z'),
    stored(S.monzaR, 'race', MONZA, '2026-11-01T19:00:00Z'),
  ],
};

// ---------------------------------------------------------------- cases

type Data = Partial<{ [K in keyof (typeof widget)['data']]: unknown }>;
const base = { list, values, preview: { preview: null } satisfies ProfilesPreview, sessions: storedSessions };

/** The data states of the mockups; the tab each opens on is its `caseOptions` (the first case is the baseline). */
export const cases = {
  /** profile-browser.html: the driver profiles between sessions; the tree's first profile (driver defaults) open. */
  profiles: base,
  /** profile-browser.html "Track · Suzuka": the track profiles. */
  tracks: base,
  /** learning-run.html: after one race, the new sessions' profiles. */
  learn: { ...base, preview: { preview: RUN } },
  /** learning-run.html "a run in progress". */
  learnRunning: { ...base, preview: { preview: RUNNING } },
  /** No run yet. */
  learnEmpty: base,
  /** association.html: the running session's association. */
  session: { ...base, association, cars, driver: driverSpans() },
  /** association-correction.html: the stored tab. */
  stored: base,
  /** Task M9b (Q6 A): driver defaults with a per-setting entry, its shared value and the two copies with data of their own. */
  copies: { ...base, values: valuesWithCopies },
} satisfies Record<string, Data>;

export const caseOptions: Record<keyof typeof cases, Record<string, unknown>> = {
  profiles: { tab: 'profiles', type: 'driver' },
  tracks: { tab: 'profiles', type: 'track' },
  learn: { tab: 'learn' },
  learnRunning: { tab: 'learn' },
  learnEmpty: { tab: 'learn' },
  session: { tab: 'session' },
  stored: { tab: 'stored' },
  copies: { tab: 'profiles', type: 'driver' },
};

/** The fit sizes: both mode minimums. */
export const fit: NonNullable<GalleryEntry<typeof widget>['fit']> = [
  { mode: 'compact', cols: 74, rows: 12 },
  { mode: 'full', cols: 134, rows: 31 },
];
