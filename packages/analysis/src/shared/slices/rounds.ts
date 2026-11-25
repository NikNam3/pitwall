// A session's final basis and the rounds (C62, glossary "round"; race model design R12): a race's round is its basis
// and its qualifying's basis practice; rounds sharing a session merge (a sprint and its grand prix: one round, open
// until every race in it is complete; Plan 1's ruling on "rounds with a sprint"); a session no race names is a round of
// one, never open; sessions keyed by session uid + weekend id, so two feeds count once.
import { NO_BASIS, type DecisionRecord, type SessionBasis, type SessionKind, type SessionRef } from '@pitwall/domain';
import type { DeepReadonly } from '@pitwall/engine/readers';

/** A stored session of the own weekend, as `finalBasis` reads it. */
export type EarlierSession = { ref: SessionRef; kind: SessionKind | 'none' };

const copyRef = (r: DeepReadonly<SessionRef>): SessionRef => ({ sessionUid: r.sessionUid, weekendId: r.weekendId });
const copyBasis = (b: DeepReadonly<SessionBasis>): SessionBasis => ({ practice: b.practice.map(copyRef), qualifying: b.qualifying === null ? null : copyRef(b.qualifying) });

/**
 * A session's final basis (C62): the newest `basisChosen` of its projection's decisions, else its start basis, else
 * (a recording without a basis sidecar) the own weekend's earlier sessions of the seat, `ownWeekendEarlier` oldest
 * first: every earlier practice and, for a race only, the newest earlier qualifying. The rule of the bridge's
 * preselection (`apps/bridge/src/pipeline/session-basis.ts`) for the own weekend.
 */
export function finalBasis(
  startBasis: SessionBasis | null,
  decisions: readonly DeepReadonly<DecisionRecord>[],
  ownWeekendEarlier: readonly EarlierSession[],
  kind: SessionKind | 'none',
): SessionBasis {
  for (let i = decisions.length - 1; i >= 0; i -= 1) {
    const d = decisions[i];
    if (d?.kind === 'basisChosen') return copyBasis(d.basis);
  }
  if (startBasis !== null) return copyBasis(startBasis);
  const practice = ownWeekendEarlier.filter((s) => s.kind === 'practice').map((s) => copyRef(s.ref));
  const newestQualifying = kind === 'race' ? ownWeekendEarlier.filter((s) => s.kind === 'qualifying').at(-1) : undefined;
  return { practice, qualifying: newestQualifying === undefined ? NO_BASIS.qualifying : copyRef(newestQualifying.ref) };
}

/** A stored session as `rounds` reads it: `basis` is its final basis (`finalBasis`). */
export type RoundSession = { ref: SessionRef; kind: SessionKind | 'none'; complete: boolean; basis: SessionBasis };

/** One round: its sessions, its races, and whether it is open (a race of it not complete). */
export type Round = { members: SessionRef[]; races: SessionRef[]; open: boolean };

const keyOf = (r: SessionRef): string => `${r.sessionUid}@${r.weekendId}`;

/**
 * A round's id from its members (C62 "Rounds"): `round:<sessionUid>/<weekendId>` of its first member in that key's
 * order, so it depends neither on the members' order nor on any one weekend id; the stored rounds' rule, used for the
 * live session with its basis sessions too.
 */
export function roundIdOf(members: readonly DeepReadonly<SessionRef>[]): string {
  const first = members.map((r) => `${r.sessionUid}/${r.weekendId}`).sort()[0];
  if (first === undefined) throw new Error('roundIdOf: a round without members');
  return `round:${first}`;
}

/** Every round of `sessions`; a session listed twice (two feeds) counts once. */
export function rounds(sessions: readonly RoundSession[]): Round[] {
  // One entry per session (two feeds count once); a session listed twice is complete once any of its rows is.
  const byKey = new Map<string, RoundSession>();
  for (const s of sessions) {
    const k = keyOf(s.ref);
    const known = byKey.get(k);
    byKey.set(k, known === undefined ? s : { ...known, complete: known.complete || s.complete });
  }

  // Union-find over session keys: a race joins its basis and its qualifying's basis practice (R12).
  const parent = new Map<string, string>();
  const refs = new Map<string, SessionRef>();
  const find = (k: string): string => {
    let root = k;
    while (parent.get(root) !== root) root = parent.get(root) as string;
    parent.set(k, root);
    return root;
  };
  const add = (r: SessionRef): string => {
    const k = keyOf(r);
    if (!parent.has(k)) {
      parent.set(k, k);
      refs.set(k, copyRef(r));
    }
    return k;
  };
  const join = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const s of byKey.values()) add(s.ref);
  for (const s of byKey.values()) {
    if (s.kind !== 'race') continue;
    const race = keyOf(s.ref);
    const named = [...s.basis.practice];
    if (s.basis.qualifying !== null) {
      named.push(s.basis.qualifying);
      const qualifying = byKey.get(keyOf(s.basis.qualifying));
      if (qualifying !== undefined) named.push(...qualifying.basis.practice);
    }
    for (const r of named) join(race, add(r));
  }

  // Members are stored sessions only; a named session not stored still joins the rounds naming it.
  const out = new Map<string, Round>();
  for (const k of parent.keys()) {
    if (!byKey.has(k)) continue;
    const root = find(k);
    let round = out.get(root);
    if (round === undefined) {
      round = { members: [], races: [], open: false };
      out.set(root, round);
    }
    round.members.push(refs.get(k) as SessionRef);
    const s = byKey.get(k);
    if (s?.kind === 'race') {
      round.races.push(refs.get(k) as SessionRef);
      if (!s.complete) round.open = true;
    }
  }
  return [...out.values()];
}
