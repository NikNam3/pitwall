// The learning preview and staleness (race model Plan 2 Task M7; R22, R25a, R37; math §9.3): pure functions over a learn's
// outcome (`LearnOutcome`, from the runner) and the store's profiles. The preview: per profile the values the run would
// save (`next`), those they replace (`previous`, as resolved), each chosen session's own values or why it was skipped,
// and the summary (the entries that move, the largest move in units of the old total spread, `fresh`, `stale`). The
// staleness: which saved learned values to flag (never recomputed, never dropped).
import type { ProfilesPreviewRun } from '@pitwall/contracts';
import { profileKindOf, type EntryDeclaration, type EntryKey, type LearnHyper, type Profile, type ProfileId, type ProfileType, type ProfileValue, type SessionRef, type ValueRef } from '@pitwall/domain';
import type { EstimatorId } from '@pitwall/engine/readers';
import { isHumanProfile, sessionName, type Stage } from './chain.ts';
import { valueFingerprint } from './spreads.ts';
import { statsKey, type CheckOutcome, type LearnOutcome, type StatWanted } from './worker.ts';

type Learned = Extract<ProfileValue['source'], { kind: 'learned' }>;
type PreviewSkip = NonNullable<ProfilesPreviewRun['profiles'][string]['perSession'][number]['skipped']>;

const sameRef = (a: SessionRef, b: SessionRef): boolean => a.sessionUid === b.sessionUid && a.weekendId === b.weekendId;
const plainRef = (r: SessionRef): SessionRef => ({ sessionUid: r.sessionUid, weekendId: r.weekendId });

/** The generated spreads' suffixes (a τ, a between spread, a race-length spread). */
const GENERATED = /\.(tauRound|tauSession|tauBetween|raceLengthBetween)$/;

/** The estimator that learns held key `key`: its declaration's, else its entry's (without `#<rl>` and a generated suffix). */
export function estimatorOfKey(entries: readonly EntryDeclaration[], key: EntryKey): EstimatorId | undefined {
  const direct = entries.find((e) => e.key === key);
  if (direct !== undefined) return direct.estimator;
  let root = key;
  while (GENERATED.test(root)) root = root.replace(GENERATED, '');
  const hash = root.indexOf('#');
  if (hash >= 0) root = root.slice(0, hash);
  return entries.find((e) => e.key === root)?.estimator;
}

/** The stage a profile's values are learned in (the cut, R44). */
const stageOf = (profile: ProfileId): Stage => (isHumanProfile(profile) ? 'human' : 'ai');

/** Every saved learned value with its ref. */
function learnedValues(profiles: readonly Profile[]): { profile: Profile; key: EntryKey; ref: ValueRef; value: ProfileValue; source: Learned }[] {
  return profiles.flatMap((profile) =>
    Object.entries(profile.values).flatMap(([key, value]) =>
      value.source.kind === 'learned' ? [{ profile, key, ref: `${profile.id}|${key}` as ValueRef, value, source: value.source }] : [],
    ),
  );
}

/**
 * The statistics staleness compares (math §9.3): per saved learned value resting on one of `sessions` (all, when not
 * given), its estimator and stage there, each once.
 */
export function statsWanted(profiles: readonly Profile[], entries: readonly EntryDeclaration[], sessions?: readonly SessionRef[]): StatWanted[] {
  const out = new Map<string, StatWanted>();
  for (const v of learnedValues(profiles)) {
    const estimator = estimatorOfKey(entries, v.key);
    if (estimator === undefined) continue;
    for (const s of v.source.sessions) {
      if (sessions !== undefined && !sessions.some((x) => sameRef(x, s.ref))) continue;
      const stage = stageOf(v.profile.id);
      out.set(statsKey(estimator, s.ref, stage), { session: plainRef(s.ref), estimator, stage });
    }
  }
  return [...out.values()];
}

/** What staleness compares the saved values with. */
export type StalenessInput = {
  profiles: readonly Profile[];
  entries: readonly EntryDeclaration[];
  /** Each value as the store resolves it now (undefined: none). */
  current: (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
  /** Each value's declared default now (undefined: none). */
  declared: (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
  /** The runner's fresh statistics fingerprints and estimator versions, the newest stored session's game version. */
  outcome: Pick<CheckOutcome, 'stats' | 'versions' | 'newestGameVersion'>;
  /** The newest saved run's hyperparameters (none before a save). */
  hyper: LearnHyper | null;
};

/**
 * The saved learned values to flag stale (math §9.3; R22, R25a): a statistic it rests on changed (by fingerprint, only
 * where measured now), a value it used changed, its estimator's version changed, a session it rests on is excluded from
 * its profile, its game version is not the newest stored session's, or its hyperparameters are not the newest run's.
 * Values flagged already are left out.
 */
export function staleRefs(i: StalenessInput): Set<ValueRef> {
  const out = new Set<ValueRef>();
  const sameHyper = (a: LearnHyper, b: LearnHyper): boolean => a.halfLifeAiDays === b.halfLifeAiDays && a.halfLifeHumanDays === b.halfLifeHumanDays && a.nu === b.nu;
  for (const v of learnedValues(i.profiles)) {
    if (v.value.stale) continue;
    const estimator = estimatorOfKey(i.entries, v.key);
    const stale =
      v.source.sessions.some((s) => {
        if (estimator === undefined) return false;
        const now = i.outcome.stats[statsKey(estimator, s.ref, stageOf(v.profile.id))];
        return now !== undefined && now !== s.stats;
      }) ||
      (Object.entries(v.source.used) as [ValueRef, string][]).some(([ref, fp]) => {
        const at = ref.indexOf('|');
        const [profile, key] = [ref.slice(0, at), ref.slice(at + 1)];
        // a read its run did not learn was its declared default (R44: a run reads only its own values): it changed only
        // if that default did; a read the run learned changed when the value in force differs (relearned, overridden)
        const declared = valueFingerprint(i.declared(profile, key));
        return fp === declared ? false : valueFingerprint(i.current(profile, key)) !== fp;
      }) ||
      (estimator !== undefined && i.outcome.versions[estimator] !== undefined && i.outcome.versions[estimator] !== v.source.estimatorVersion) ||
      v.source.sessions.some((s) => v.profile.excluded.some((x) => sameRef(x, s.ref))) ||
      (i.outcome.newestGameVersion !== null && v.source.gameVersion !== i.outcome.newestGameVersion) ||
      (i.hyper !== null && !sameHyper(i.hyper, v.source.hyper));
    if (stale) out.add(v.ref);
  }
  return out;
}

/** What the preview is built from beside the learn's outcome. */
export type PreviewInput = {
  outcome: LearnOutcome;
  hyper: LearnHyper;
  fingerprint: string;
  ranAt: string;
  durationMs: number;
  chosen: number;
  /** The sessions of the newest saved run (none before a save): a used session not among them is fresh. */
  lastRunSessions: readonly SessionRef[] | null;
  /** Each profile's value now, resolved (undefined: none), what `previous` holds. */
  previous: (profile: ProfileId, key: EntryKey) => ProfileValue | undefined;
  /** Each profile as stored: its excluded sessions and whether it holds a stale value. */
  profile: (id: ProfileId) => { excluded: readonly SessionRef[]; stale: boolean } | undefined;
};

const POPULATION_KINDS: ReadonlySet<string> = new Set(['trackPopulation', 'carPopulation', 'tyrePopulation', 'aiPopulation', 'driverDefaults']);
const isPopulation = (id: ProfileId): boolean => {
  try {
    return POPULATION_KINDS.has(profileKindOf(id));
  } catch {
    return false;
  }
};

const numberOf = (v: ProfileValue): number => (v.value.known ? v.value.value : Number.NaN);

/** The preview of one learn (R37). */
export function buildPreview(i: PreviewInput): ProfilesPreviewRun {
  const { outcome } = i;
  const values = outcome.result?.values ?? {};
  const used = outcome.sessions.filter((s) => s.read && !s.open).map((s) => plainRef(s.ref));
  const fresh = i.lastRunSessions === null ? used : used.filter((r) => !i.lastRunSessions?.some((x) => sameRef(x, r)));
  const ids = new Set<ProfileId>([...Object.keys(values), ...outcome.sessions.flatMap((s) => s.named)]);
  const profiles: ProfilesPreviewRun['profiles'] = {};
  const summary: ProfilesPreviewRun['summary'] = [];
  for (const id of [...ids].sort()) {
    const next = values[id] ?? {};
    const previous: Record<EntryKey, ProfileValue> = {};
    for (const key of Object.keys(next)) {
      const p = i.previous(id, key);
      if (p !== undefined) previous[key] = p;
    }
    const stored = i.profile(id);
    const perSession = outcome.sessions
      .filter((s) => s.read)
      .map((s): ProfilesPreviewRun['profiles'][string]['perSession'][number] => {
        const skipped: PreviewSkip | undefined = s.open
          ? 'openRound'
          : (stored?.excluded ?? []).some((x) => sameRef(x, s.ref))
            ? 'excluded'
            : !isPopulation(id) && !s.named.includes(id)
              ? 'notDriven'
              : s.equalCars && typeOfId(id) !== 'driver'
                ? 'equalCars'
                : undefined;
        if (skipped !== undefined) return { session: plainRef(s.ref), own: {}, skipped };
        const mine = outcome.own[sessionName(s.ref)]?.[id] ?? {};
        const own: Record<EntryKey, number | null> = {};
        for (const key of new Set([...Object.keys(next), ...Object.keys(mine)])) own[key] = mine[key] ?? null;
        return { session: plainRef(s.ref), own };
      });
    profiles[id] = { perSession, next, previous };
    // the summary: the entries that move and the largest move in units of its old total spread (R37)
    let moved = 0;
    let largest: ProfilesPreviewRun['summary'][number]['largest'] | undefined;
    for (const [key, n] of Object.entries(next)) {
      const p = previous[key];
      if (p === undefined) continue;
      const dSigma = Math.abs(numberOf(n) - numberOf(p)) / p.total;
      const moves = numberOf(n) !== numberOf(p) || n.total !== p.total;
      if (moves) moved++;
      if (largest === undefined || (Number.isFinite(dSigma) ? dSigma : Number.MAX_VALUE) > (Number.isFinite(largest.dSigma) ? largest.dSigma : Number.MAX_VALUE)) {
        largest = { key, previous: p, next: n, dSigma };
      }
    }
    if (largest === undefined) continue;
    const isFresh = Object.values(next).some((v) => v.source.kind === 'learned' && v.source.sessions.some((s) => fresh.some((f) => sameRef(f, s.ref))));
    summary.push({ profile: id, type: typeOfId(id), moved, largest, fresh: isFresh, stale: stored?.stale ?? false });
  }
  return {
    fingerprint: i.fingerprint,
    hyper: i.hyper,
    ranAt: i.ranAt,
    durationMs: i.durationMs,
    sessions: { used, chosen: i.chosen, fresh },
    summary,
    profiles,
  };
}

const typeOfId = (id: ProfileId): ProfileType => id.split(':')[0] as ProfileType;
