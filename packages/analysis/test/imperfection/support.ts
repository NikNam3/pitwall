// Shared by E18's tests (race model Plan 2 E18; math §2.7, §3.2; design §8, §11; R60, R61, R62; C26, C39, C43, C62a):
// stored race slices built on F6's test races (`../mistakes/race.ts`: mini-sector crossings, lap records, closed spans),
// with each car's start, its losses (F6's delays), its driver roles, an SC, the finish; a read of every catalogue value at
// its declared default; the observations' value references.
import {
  carDriverSpans,
  carId,
  known,
  unknown,
  weekendPhaseSpans,
  type Association,
  type EntryKey,
  type MachineId,
  type ProfileId,
  type ProfileValue,
  type Span,
  type ValueRef,
} from '@pitwall/domain';
import { type DeepReadonly, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue, type SessionSlice } from '@pitwall/engine/readers';
import { LEARN_HYPER_DEFAULTS } from '@pitwall/domain';
import { history } from '../../../../test-support/builders/index.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { ALL_ENTRIES } from '../../src/shared/entries/index.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { chain, PACE_MS, raceOf, scDetail, type CarRun, type Delay } from '../mistakes/race.ts';

export const DISTRIBUTION = 'imperfection.distribution';
export const SCALE_KEY = 'imperfection.scale';
export const SHAPE_KEY = 'imperfection.shape';

/**
 * The pace chain E18 reads (plan row E18, design §8 "pace", review F8): `driver-pace.offset` and its reads (row E11:
 * `car-pace.offset`, `tyre-pace.*` (E3's two estimators), `track-evolution.fuel-evolution`).
 */
export const PACE_CHAIN = ['driver-pace.offset', 'car-pace.offset', 'tyre-pace.fresh-offset', 'tyre-pace.loss-per-pct', 'track-evolution.fuel-evolution'] as const;

export const AI5 = 'driver:ai:5';
export const AI6 = 'driver:ai:6';
export const PERSON = 'driver:person:alex';

/** The estimator `id` among `es`; a missing one fails the test that needs it, not the file. */
export const estimatorOf = (es: readonly Estimator<unknown>[] | undefined, id: string): Estimator<unknown> => {
  const e = (es ?? []).find((x) => x.id === id);
  if (e === undefined) throw new Error(`no estimator ${id} in IMPERFECTION_ESTIMATORS`);
  return e;
};

export const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;

/** The context `measure` and `observe` run under in these tests: no config overrides, the pipeline's ν (review H8). */
export const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };

/** Who drives a car from lap `fromLap` on (its first lap: 1). */
export type RoleStep = { role: 'ai' | 'human'; fromLap: number };

/** One car of a test race: its slot, when it crosses (1, 0), its laps, its losses (F6's delays), its roles (default: AI throughout). */
export type SimCar = { car: number; startAt: number; laps: number; delays?: readonly Delay[]; roles?: readonly RoleStep[] };

export type SimRace = {
  cars: readonly SimCar[];
  association: Association;
  uid?: string;
  /** A safety car (the session phase `neutralised`) over these times. */
  sc?: { from: number; to: number };
  /** The chequered flag (the session phase `finished`); default: after the last crossing. */
  finishAt?: number;
};

/** The start of a car's lap `lap` with its delays before it. */
const lapStartOf = (c: SimCar, lap: number): number => c.startAt + (lap - 1) * PACE_MS + (c.delays ?? []).filter((d) => d.lap < lap).reduce((s, d) => s + d.ms, 0);

/**
 * A stored race (every span closed, C28): F6's crossings and lap records of each car, its car-location (track) and
 * car-driver spans (by its roles), the session phase (racing, an SC if given, finished, postSession) and the weekend
 * phase; frames numbered by their times (`frame = at`, C26), as F6's race helper does.
 */
export function raceSlice(race: SimRace): DeepReadonly<SessionSlice> {
  const runs: CarRun[] = race.cars.map((c) => ({ car: c.car, startAt: c.startAt, laps: c.laps, delays: c.delays ?? [] }));
  const built = raceOf({ runs });
  const lastCrossing = Math.max(1, ...built.crossings.map((c) => c.at));
  const finishAt = race.finishAt ?? lastCrossing + 1;
  const end = Math.max(finishAt, lastCrossing) + 120_000;
  const spans: Span[] = [];
  const closed = (machine: MachineId, owner: { car?: number }, steps: { kind: string; at: number; detail?: unknown }[]): void => {
    for (const s of chain(machine, owner, steps, end)) spans.push(s as Span);
  };
  closed(weekendPhaseSpans.machine, {}, [{ kind: 'race', at: 0, detail: { format: 'grandPrix' } }]);
  closed('session-phase-race', {}, [
    { kind: 'racing', at: 0 },
    ...(race.sc === undefined ? [] : [{ kind: 'neutralised', at: race.sc.from, detail: scDetail(race.sc.from) }, ...(race.sc.to < finishAt ? [{ kind: 'racing', at: race.sc.to }] : [])]),
    { kind: 'finished', at: finishAt },
    { kind: 'postSession', at: finishAt + 60_000 },
  ]);
  for (const c of race.cars) {
    closed('car-location', { car: c.car }, [{ kind: 'track', at: 0 }]);
    closed('car-status', { car: c.car }, [{ kind: 'competing', at: 0 }]);
    const roles = c.roles ?? [{ role: 'ai' as const, fromLap: 1 }];
    closed(
      carDriverSpans.machine,
      { car: c.car },
      roles.map((r) => ({ kind: r.role, at: r.fromLap <= 1 ? 0 : lapStartOf(c, r.fromLap) })),
    );
  }
  const byMachine: Record<MachineId, Span[]> = {};
  for (const s of spans) (byMachine[s.machine] ??= []).push(s);
  for (const list of Object.values(byMachine)) list.sort((a, b) => a.endFrame - b.endFrame);
  const projection = history({ crossings: built.crossings, laps: built.laps, events: built.events, spans: byMachine });
  const laps = Math.max(1, ...race.cars.map((c) => c.laps));
  return sliceOf({
    ref: { sessionUid: (race.uid ?? 'sim') as never, weekendId: `w-${race.uid ?? 'sim'}` },
    feedCar: carId(0),
    kind: 'race',
    startedAt: '2026-11-20T18:00:00Z',
    projection,
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(laps, 0), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: race.association,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;
}

/** An association of car slots: cars by slot, AI drivers and persons as given (null: none). */
export const associationOf = (ai: readonly (ProfileId | null)[], human: readonly (ProfileId | null)[] = ai.map(() => null)): Association => ({
  track: 'track:3',
  car: ai.map((_, slot) => `car:${slot}`),
  tyre: { 16: 'tyre:16' },
  aiDriver: [...ai],
  humanDriver: [...human],
});

/** Every catalogue value (no per-setting copy) at its declared default, in any profile: what `observe` and `estimate` may read. */
export const declaredRead: ReadValue = (_profile, key) => {
  const d = ALL_ENTRIES.find((x) => x.key === key);
  if (d === undefined || !('value' in d.declared) || !d.declared.value.known) return undefined;
  return pv(d.declared.value.value, d.declared.spread);
};

/** The value references an observation names: its normal and counts values and every block's refs. */
export const observedRefs = (out: { values: Readonly<Record<ValueRef, Observation>>; blocks: readonly { refs: readonly ValueRef[] }[] }): ValueRef[] => [
  ...(Object.keys(out.values) as ValueRef[]),
  ...out.blocks.flatMap((b) => b.refs),
];

/** The part of an observation about `profile`: its values and block values whose ref names it (for equality checks). */
export const observedOf = (out: ReturnType<Estimator<unknown>['observe']>, profile: ProfileId): unknown => ({
  values: Object.fromEntries(Object.entries(out.values).filter(([r]) => r.startsWith(`${profile}|`))),
  blocks: out.blocks.filter((b) => b.refs.some((r) => r.startsWith(`${profile}|`))),
});

/** Per profile and type the pace chain's catalogue values (declared defaults) a run snapshot would hold: what a refined pass may read. */
export function paceChainValues(profiles: readonly ProfileId[]): ProfileValues {
  const typeOf = (p: ProfileId): string => p.split(':')[0] as string;
  const out: Record<ProfileId, Record<EntryKey, ProfileValue>> = {};
  for (const p of profiles) {
    for (const d of ALL_ENTRIES) {
      if (d.key.includes('#') || !(PACE_CHAIN as readonly string[]).includes(d.estimator) || d.type !== typeOf(p)) continue;
      if (!('value' in d.declared) || !d.declared.value.known) continue;
      (out[p] ??= {})[d.key] = pv(d.declared.value.value, d.declared.spread);
    }
  }
  return out;
}
