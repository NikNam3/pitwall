// The classes of a session's pit stops (race model R41, R41a, R52; math §2.4; review I7): stop time and lane loss learn
// from routine stops only; repairs teach `pit-stop.repairMs`, double stacks `pit-stop.releaseGapMs`; unclassified stops
// teach nothing.
import { carActivityRaceSpans, currentLaps, type CarId, type DamageParts, type Known, type LapRecord, type Ms, type PitStopRecord } from '@pitwall/domain';
import { spansOverlapping, type DeepReadonly, type MembershipSource } from '@pitwall/engine/readers';

/** Two cars of one team in the box at once: `second` = the later arrival; box times from the `boxStop` spans (race clock, C35). */
export type DoubleStack = { first: DeepReadonly<PitStopRecord>; second: DeepReadonly<PitStopRecord>; firstBoxExit: Ms; secondBoxArrival: Ms; secondBoxExit: Ms };

/** A stop's box: its closed boxStop span's frames `[startFrame, endFrame)` and times on the race clock (C35). */
export type StopBox = { startFrame: number; endFrame: number; start: Ms; end: Ms };

/** A session's stops by class. */
export type StopClasses = {
  /** Each stop's box (every class), by the stop record in the lists; a stop without a boxStop span of its own has none. */
  boxes: ReadonlyMap<DeepReadonly<PitStopRecord>, StopBox>;
  routine: PitStopRecord[];
  penalty: PitStopRecord[];
  repair: PitStopRecord[];
  doubleStacks: DoubleStack[];
  /** Teaches nothing (math §2.4, R52; review I7). */
  unclassified: PitStopRecord[];
  /**
   * Whether the stop's box lies before frame `frame` (a timing-line crossing's): its box span covers no frame from
   * `frame` on, decided by the projection module's readers (`spansOverlapping` or `situationAt` at `frame`, C26), never
   * by a comparison against the span's bounds; undefined for a stop without a box.
   */
  boxBefore: (stop: DeepReadonly<PitStopRecord>, frame: number) => boolean | undefined;
};

const ACTIVITY = carActivityRaceSpans.machine;
const BOX = 'boxStop';

type Box = StopBox;

/** The front wing's damage of a known damage record: either side damaged. */
const frontWing = (d: DeepReadonly<DamageParts>): number => d.frontLeftWingPct + d.frontRightWingPct;

type Damage = 'repair' | 'none' | 'unclassified';

/**
 * A stop's damage class from its in-lap's and out-lap's `damageAtEnd`: either `unknown('realism')` → the hidden value is
 * skipped (C8), no repair (R52); any other unknown or a lap missing → unclassified (review I7); front-wing damage at the
 * in-lap's end and none at the out-lap's end → repair.
 */
function damageOf(inLap: DeepReadonly<LapRecord> | undefined, outLap: DeepReadonly<LapRecord> | undefined): Damage {
  const at: (DeepReadonly<Known<DamageParts>> | undefined)[] = [inLap?.damageAtEnd, outLap?.damageAtEnd];
  if (at.some((d) => d !== undefined && !d.known && d.reason === 'realism')) return 'none';
  const [before, after] = at;
  if (before === undefined || after === undefined || !before.known || !after.known) return 'unclassified';
  return frontWing(before.value) > 0 && frontWing(after.value) === 0 ? 'repair' : 'none';
}

/**
 * penalty: `penaltyServed`; repair: front-wing damage at the in-lap's end, none at the out-lap's end
 * (`LapRecord.damageAtEnd`); a stop whose damage is `unknown('realism')` (a rival's hidden bodywork): the hidden value is
 * skipped (C8) and the stop counts as routine (R52); a stop with damage unknown for any other reason: `unclassified`,
 * never `repair`; a double stack: two cars of one team whose `boxStop` spans (car-activity-race) overlap, the second =
 * the later arrival; routine = every other stop. Box times from the spans (race clock, C35).
 *
 * A stop's box = the car's last boxStop span after its previous stop (its frame) up to its own frame. Classes are
 * decided in this order: penalty, unclassified, repair, second car of a double stack, routine; the first car of a
 * double stack is routine unless an earlier class takes it.
 */
/** What `stopClasses` reads: the pit stops, the laps, the car-activity spans (closed, and open where a situation is given). */
export type StopSource = {
  history: Pick<MembershipSource['history'], 'pitStops' | 'laps' | 'spans'>;
  situation?: NonNullable<MembershipSource['situation']>;
};

/** `source`: only the lists it reads (C41: a caller passes no more than its unit declares). */
export function stopClasses(source: StopSource, teamOf: (car: CarId) => number | null): StopClasses {
  const stops = [...(source.history.pitStops as readonly PitStopRecord[])].sort((a, b) => a.frame - b.frame);
  const laps = currentLaps(source.history.laps as readonly LapRecord[]);
  const lapOf = new Map<string, LapRecord>();
  for (const l of laps) lapOf.set(`${l.carId}/${l.lapNumber}`, l);

  // Each stop's box, from the projection module's span coverage (C26).
  const boxOf = new Map<PitStopRecord, Box>();
  // each stop's box span itself, so its side of a frame is the projection module's answer (C26)
  const spanOf = new Map<DeepReadonly<PitStopRecord>, unknown>();
  const previousFrame = new Map<CarId, number>();
  for (const stop of stops) {
    const from = (previousFrame.get(stop.carId) ?? -1) + 1;
    previousFrame.set(stop.carId, stop.frame);
    let box: Box | undefined;
    let span: unknown;
    for (const s of spansOverlapping(source, from, stop.frame + 1, ACTIVITY, stop.carId)) {
      if (s.kind !== BOX || s.startFrame < from || !('endFrame' in s) || typeof s.endFrame !== 'number' || !('end' in s) || typeof s.end !== 'number') continue;
      if (box === undefined || s.startFrame > box.startFrame) {
        box = { startFrame: s.startFrame, endFrame: s.endFrame, start: s.start, end: s.end };
        span = s;
      }
    }
    if (box !== undefined) {
      boxOf.set(stop, box);
      spanOf.set(stop, span);
    }
  }
  // the box lies before `frame` when its span covers no frame from `frame` on
  const boxBefore = (stop: DeepReadonly<PitStopRecord>, frame: number): boolean | undefined => {
    const span = spanOf.get(stop);
    if (span === undefined) return undefined;
    return !spansOverlapping(source, frame, Infinity, ACTIVITY, stop.carId).includes(span as never);
  };

  // The second car of each double stack: a teammate's box covering a frame of this stop's box, arriving earlier
  // (frame, then car id on the same frame).
  const stackOf = new Map<PitStopRecord, DoubleStack>();
  for (const stop of stops) {
    const team = teamOf(stop.carId);
    const box = boxOf.get(stop);
    if (team === null || box === undefined) continue;
    const overlapping = new Set(spansOverlapping(source, box.startFrame, box.endFrame, ACTIVITY));
    for (const other of stops) {
      const otherBox = boxOf.get(other);
      if (other === stop || otherBox === undefined || teamOf(other.carId) !== team) continue;
      const covered = [...overlapping].some((s) => s.carId === other.carId && s.kind === BOX && s.startFrame === otherBox.startFrame);
      const earlier = otherBox.startFrame < box.startFrame || (otherBox.startFrame === box.startFrame && other.carId < stop.carId);
      if (!covered || !earlier) continue;
      const known = stackOf.get(stop);
      if (known === undefined || (boxOf.get(known.first as PitStopRecord) as Box).startFrame < otherBox.startFrame) {
        stackOf.set(stop, { first: other, second: stop, firstBoxExit: otherBox.end, secondBoxArrival: box.start, secondBoxExit: box.end });
      }
    }
  }

  const classes: StopClasses = { boxes: boxOf, routine: [], penalty: [], repair: [], doubleStacks: [], unclassified: [], boxBefore };
  for (const stop of stops) {
    if (stop.penaltyServed) {
      classes.penalty.push(stop);
      continue;
    }
    const damage = damageOf(lapOf.get(`${stop.carId}/${stop.lap}`), lapOf.get(`${stop.carId}/${stop.lap + 1}`));
    if (damage === 'unclassified') classes.unclassified.push(stop);
    else if (damage === 'repair') classes.repair.push(stop);
    else {
      const stack = stackOf.get(stop);
      if (stack !== undefined) classes.doubleStacks.push(stack);
      else classes.routine.push(stop);
    }
  }
  return classes;
}
