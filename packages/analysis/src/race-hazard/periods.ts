// What a race's SC and VSC periods are for `race-hazard`'s estimators (race model Plan 2 E15; math §2.6; C18, C25, C26;
// supervisor rulings Q1–Q3): the confirmed SC and VSC spans of the race's session-phase sub-machine (`shared/
// neutralised.ts`; a red flag is neither), each with its duration in the leader's laps it touches (through `lap-classes`'
// `lapNeutralisationKind`), over the race's laps (the leader's, lap 1 included). A period cut short by the finish or a
// red flag counts as a period but has no duration. A practice, a qualifying and an equal-car race teach nothing (the
// entries teach races only; design §4).
import { currentLaps, sessionPhaseRaceSpans, type LapRecord, type ProfileId, type Span } from '@pitwall/domain';
import { situationAt, spansOverlapping, type DeepReadonly, type SessionSlice } from '@pitwall/engine/readers';
import { lapNeutralisationKind } from '../lap-classes/index.ts';
import { isNeutralisation, neutralisationKind } from '../shared/neutralised.ts';
import { endsRace, rowOf } from './behaviour.ts';

/** One period: its car and its duration in the leader's laps it touches (`null`: cut short, or touching none). */
export type Period = { kind: 'SC' | 'VSC'; laps: number | null };

/** A session as the estimators read it: its track, whether it teaches, the race's laps and its periods. */
export type RacePeriods = { track: ProfileId; teaches: boolean; laps: number; periods: readonly Period[] };

const MACHINE = sessionPhaseRaceSpans.machine;

/** Whether `next` ends a period before its own end: its behaviour-table row says the race is over or stopped (C44). */
const cutsShort = (next: DeepReadonly<{ kind: string }>): boolean => endsRace(rowOf(MACHINE, next.kind));

/** The leader's laps: per lap number the record completed first (the current one, C25), in lap order. */
const leaderLaps = (laps: readonly DeepReadonly<LapRecord>[]): DeepReadonly<LapRecord>[] => {
  const first = new Map<number, DeepReadonly<LapRecord>>();
  for (const lap of currentLaps(laps as LapRecord[])) {
    const held = first.get(lap.lapNumber);
    if (held === undefined || lap.frame < held.frame) first.set(lap.lapNumber, lap);
  }
  return [...first.values()].sort((a, b) => a.lapNumber - b.lapNumber);
};

/**
 * The leader's laps `span` touches (frames `[startFrame, endFrame)`): each leader lap covering one of its frames (from
 * the leader's previous lap's crossing to its own) that ran under an SC or VSC by its record, and the leader's lap in
 * progress where the span ends after the leader's last crossing.
 */
const lapsTouched = (span: DeepReadonly<Span>, leader: readonly DeepReadonly<LapRecord>[]): number => {
  const only = { history: { spans: { [MACHINE]: [span] } } }; // the projection's range query over this span (C26)
  let n = 0;
  let from = Number.NEGATIVE_INFINITY;
  for (const lap of leader) {
    const to = lap.frame as number;
    if (spansOverlapping(only, from, to, MACHINE).length > 0 && lapNeutralisationKind(lap) !== null) n += 1;
    from = to;
  }
  if (spansOverlapping(only, from, Number.POSITIVE_INFINITY, MACHINE).length > 0) n += 1;
  return n;
};

/** The race's periods and laps of `slice` (nothing taught outside a race or in an equal-car race). */
export function racePeriods(slice: DeepReadonly<SessionSlice>): RacePeriods {
  const track = slice.association.track;
  const equal = slice.settings.equalCars;
  if (slice.kind !== 'race' || (equal.known && equal.value)) return { track, teaches: false, laps: 0, periods: [] };
  const leader = leaderLaps(slice.projection.laps);
  const spans = (slice.projection.spans[MACHINE] ?? []) as readonly DeepReadonly<Span>[];
  const periods: Period[] = [];
  for (const span of spans) {
    if (!isNeutralisation(MACHINE, span)) continue;
    const kind = neutralisationKind(span);
    if (kind === 'red') continue;
    // the session phase covering the period's end frame is the one after it (C26: membership from the projection module)
    const cut = (situationAt({ history: slice.projection }, span.endFrame)[MACHINE] ?? []).some(cutsShort);
    const laps = cut ? 0 : lapsTouched(span, leader);
    periods.push({ kind, laps: laps > 0 ? laps : null });
  }
  return { track, teaches: true, laps: leader.length, periods };
}
