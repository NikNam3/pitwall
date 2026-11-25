// Wording of the garage panel (mockups docs/design/race-model/, gen.mjs `TEXT` and the line builders); text shared with
// the kit lives in kit/text.ts. No sentence in the panel; hovers may be phrases.
import type { ProfilesPreviewRun } from '@pitwall/contracts';
import type { ProfileType, SessionKind } from '@pitwall/domain';

type PreviewSkip = NonNullable<ProfilesPreviewRun['profiles'][string]['perSession'][number]['skipped']>;

/** The tab line: the profile types, the learning run, the running session's association, the stored sessions. */
export const tabs = { track: 'track', car: 'car', tyre: 'tyre', driver: 'driver', learn: 'learn', session: 'session', stored: 'stored' } as const;

/** The marks. */
export const stale = 'stale';
export const override = 'ᵒ';
export const corrected = 'ᶜ';
export const open = 'open';
export const none = '–';
export const unassigned = 'unassigned';
export const more = (n: number): string => `⋮ ${n}`;
export const opened = '▾';
export const selected = '▸';
export const arrow = '→';
export const plusMinus = '±';
export const chosen = '[x]';
export const leftOut = '[ ]';

/** The profiles tab. */
export const profiles = {
  head: { entry: 'ENTRY', value: 'VALUE', spread: '±', source: 'SOURCE' },
  learned: (sessions: number, day: string): string => `learned ${sessions} · ${day}`,
  override: 'override',
  /** A race-length copy's key cell, indented under its shared row: its setting, and a copy's τ by its name (Q6 A). */
  copy: (setting: string, tau?: string): string => `  ${setting}${tau === undefined ? '' : ` .${tau}`}`,
  newPerson: '+ person',
  personHover: 'profiles.person.create',
} as const;

/** An entry's provenance lines (labels faint, values plain) and its override fields. */
export const provenance = {
  own: 'own',
  df: 'df',
  sessions: 'sessions',
  estimator: 'estimator',
  version: (v: number): string => `v${v}`,
  game: 'game',
  against: 'against',
  factor: (f: string): string => `×${f}`,
  value: 'value',
  total: '±',
  note: 'note',
  set: 'set',
  clear: 'clear',
  setHover: 'profiles.override.set',
  clearHover: 'profiles.override.clear',
} as const;

/** The learn tab. */
export const learn = {
  sessions: 'sessions',
  fresh: (n: number): string => `new ${n}`,
  halfLife: 'half-life',
  ai: 'AI',
  human: 'human',
  days: 'd',
  nu: 'ν',
  run: 'run',
  fit: 'fit everything',
  fitHover: 'profiles.learn.preview',
  save: 'save all',
  saveHover: 'profiles.learn.save',
  ranAt: (day: string, took: string): string => `${day} · ${took}`,
  rebuild: 'rebuild',
  measure: 'measure',
  estimate: 'estimate',
  progress: (done: number, of: number): string => `${done}/${of}`,
  show: 'show',
  filters: { new: 'new sessions', moved: 'moved ≥ 0.5σ', all: 'all' },
  totals: (profiles: number, moved: number, fresh: number, stale: number): string => `${profiles} profiles · ${moved} ≥ 0.5σ · ${fresh} new · ${stale} stale`,
  head: { profile: 'PROFILE', n: 'N', key: 'LARGEST MOVE', old: 'OLD', next: 'NEW', dSigma: 'Δσ', sessions: 'SESSIONS' },
  freshMark: 'new',
  groups: { driver: 'drivers', car: 'cars', track: 'tracks', tyre: 'tyres' } as const satisfies Record<ProfileType, string>,
  back: '‹ back',
  values: 'VALUES',
  own: 'OWN',
  excludeHover: 'profiles.exclude',
  includeHover: 'profiles.include',
  skipped: {
    openRound: 'open round',
    excluded: 'excluded',
    notDriven: 'not driven',
    equalCars: 'equal cars',
    realism: 'realism',
    notDry: 'not dry',
  } as const satisfies Record<PreviewSkip, string>,
} as const;

/** The session and stored tabs. */
export const association = {
  head: { role: 'ROLE', profile: 'PROFILE', n: '#', team: 'TEAM', car: 'CAR', ai: 'AI DRIVER', person: 'PERSON', now: 'NOW', human: 'H', aiLaps: 'AI', session: 'SESSION', unassigned: 'UNAS' },
  track: 'track',
  tyre: (compound: number): string => `tyre ${compound}`,
  tyres: 'tyres',
  now: { ai: 'AI', human: 'human' },
  noneChoice: 'none',
  setHover: 'profiles.association.set',
  correctHover: 'profiles.association.correct',
  session: 'session',
  weekend: 'weekend',
  corrected: 'corrected',
  stale: 'stale',
} as const;

/** A session's kind, as the stored list and the drill-down show it. */
export const sessionKind = { practice: 'FP', qualifying: 'Q', race: 'R' } as const satisfies Record<SessionKind, string>;

/** A rejection without the bridge's message. */
export const rejectedNoReason = 'rejected';
export const rejected = (message: string): string => `rejected: ${message}`;
