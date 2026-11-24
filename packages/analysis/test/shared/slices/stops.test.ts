// A session's pit stops by class (race model Plan 2 Task L1; R41, R41a, R52; math §2.4; review I7): penalty-served,
// repair (front-wing damage at the in-lap's end, none at the out-lap's end), the second car of a double stack (two cars
// of one team whose boxStop spans overlap), unclassified (damage unknown for a reason other than realism) and routine
// (every other stop; realism-hidden damage counts as routine, R52). Box times come from the car-activity-race boxStop
// spans (C26, C35), never from the stop record's lane times.
//
// Laps of 100 s: lap n completes on frame n × 1000 (race clock = frame × 100 ms). A stop on in-lap L: its car enters
// the lane on frame L × 1000 + 100, its boxStop span runs over the frames given, it leaves the lane on frame
// L × 1000 + 600 (the frame the stop record describes).
import { carId, known, unknown, type CarId, type DamageParts, type Known, type LapRecord, type PitStopRecord, type Span } from '@pitwall/domain';
import type { DeepReadonly, MembershipSource } from '@pitwall/engine/readers';
import { beforeAll, describe, expect, it } from 'vitest';
import { history, lap } from '../../../../../test-support/builders/index.ts';
import { stopClasses, type StopClasses } from '../../../src/shared/slices/index.ts';

const LAP_MS = 100_000;
const LAPS = 40;
const CARS = 6;
const ACTIVITY = 'car-activity-race';

/** Teams: cars 0 and 1 team 0, cars 2 and 3 team 1, car 4 team 2, car 5 no team known. */
const TEAMS: readonly (number | null)[] = [0, 0, 1, 1, 2, null];
const teamOf = (car: CarId): number | null => TEAMS[car] ?? null;

const NO_DAMAGE: DamageParts = { frontLeftWingPct: 0, frontRightWingPct: 0, rearWingPct: 0, floorPct: 0, diffuserPct: 0, sidepodPct: 0, gearboxPct: 0, enginePct: 0 };
const damaged = (over: Partial<DamageParts>, at: number): Known<DamageParts> => known({ ...NO_DAMAGE, ...over }, at);

/** One stop: its car, in-lap, the boxStop span's frames, and what the stop record and the laps around it carry. */
type StopCase = {
  car: number;
  lap: number;
  box: readonly [from: number, to: number];
  penaltyServed?: boolean;
  inLapDamage?: Known<DamageParts>;
  outLapDamage?: Known<DamageParts>;
};

const base = (l: number): number => l * 1000;

const CASES: readonly StopCase[] = [
  { car: 4, lap: 10, box: [base(10) + 300, base(10) + 330] }, // routine
  { car: 5, lap: 12, box: [base(12) + 300, base(12) + 330], penaltyServed: true }, // penalty
  { car: 2, lap: 14, box: [base(14) + 300, base(14) + 380], inLapDamage: damaged({ frontLeftWingPct: 20 }, 14 * LAP_MS), outLapDamage: damaged({}, 15 * LAP_MS) }, // repair
  { car: 0, lap: 20, box: [base(20) + 300, base(20) + 330] }, // double stack, first (arrives first)
  { car: 1, lap: 20, box: [base(20) + 315, base(20) + 350] }, // double stack, second: in the box while car 0 still is
  { car: 5, lap: 20, box: [base(20) + 305, base(20) + 335] }, // overlaps both, but no team known: routine
  { car: 3, lap: 25, box: [base(25) + 300, base(25) + 330], inLapDamage: unknown('realism'), outLapDamage: unknown('realism') }, // routine (R52)
  { car: 4, lap: 30, box: [base(30) + 300, base(30) + 330], inLapDamage: unknown('notReceived') }, // unclassified
  { car: 0, lap: 30, box: [base(30) + 300, base(30) + 380], inLapDamage: damaged({ frontRightWingPct: 10 }, 30 * LAP_MS), outLapDamage: damaged({}, 31 * LAP_MS) }, // repair
  { car: 1, lap: 32, box: [base(32) + 300, base(32) + 330], inLapDamage: damaged({ frontLeftWingPct: 15 }, 32 * LAP_MS), outLapDamage: damaged({ frontLeftWingPct: 15 }, 33 * LAP_MS) }, // wing not changed: routine
  { car: 2, lap: 35, box: [base(35) + 300, base(35) + 330] }, // teammates one after the other, no overlap: routine
  { car: 3, lap: 35, box: [base(35) + 340, base(35) + 370] }, // routine
];

const key = (s: DeepReadonly<PitStopRecord>): string => `${s.carId}/${s.lap}`;
const keys = (stops: readonly DeepReadonly<PitStopRecord>[]): string[] => stops.map(key).sort();

function sourceOf(cases: readonly StopCase[]): MembershipSource {
  const laps: LapRecord[] = [];
  for (let car = 0; car < CARS; car++) {
    for (let n = 1; n <= LAPS; n++) {
      const inLap = cases.find((c) => c.car === car && c.lap === n);
      const outLap = cases.find((c) => c.car === car && c.lap + 1 === n);
      const damage = inLap?.inLapDamage ?? outLap?.outLapDamage;
      laps.push(
        lap({
          carId: carId(car),
          lapNumber: n,
          lapTimeMs: LAP_MS,
          completedAt: n * LAP_MS,
          frame: base(n),
          inLap: inLap !== undefined,
          outLap: outLap !== undefined,
          ...(damage !== undefined && { damageAtEnd: damage }),
        }),
      );
    }
  }
  const pitStops: PitStopRecord[] = cases.map((c) => ({
    carId: carId(c.car),
    lap: c.lap,
    pitLaneEntry: (base(c.lap) + 100) * 100,
    pitLaneExit: (base(c.lap) + 600) * 100,
    pitLaneTimeMs: 50_000,
    stationaryTimeMs: (c.box[1] - c.box[0]) * 100,
    flag: 'green',
    penaltyServed: c.penaltyServed ?? false,
    frame: base(c.lap) + 600,
  }));
  const ids = new Map<number, number>();
  const spans: Span[] = cases.map((c) => {
    const id = ids.get(c.car) ?? 0;
    ids.set(c.car, id + 1);
    return { machine: ACTIVITY, id, carId: carId(c.car), kind: 'boxStop', start: c.box[0] * 100, end: c.box[1] * 100, confirmed: true, detail: null, startFrame: c.box[0], endFrame: c.box[1] };
  });
  return { history: history({ laps, pitStops, spans: { [ACTIVITY]: spans } }) };
}

describe('stopClasses (R41, R41a, R52; math §2.4)', () => {
  let classes: StopClasses;
  beforeAll(() => {
    classes = stopClasses(sourceOf(CASES), teamOf);
  });

  it('a penalty-served stop, a front-wing change and a double stack’s second car are not routine; the first car of a double stack is', () => {
    expect(keys(classes.penalty)).toEqual(['5/12']);
    expect(keys(classes.repair)).toEqual(['0/30', '2/14']);
    expect(classes.doubleStacks.map((d) => [key(d.first), key(d.second)])).toEqual([['0/20', '1/20']]);
    expect(keys(classes.routine)).toContain('0/20');
    expect(keys(classes.routine)).not.toContain('1/20');
    expect(keys(classes.routine)).not.toContain('5/12');
    expect(keys(classes.routine)).not.toContain('2/14');
  });

  it('every other stop is routine: teammates one after the other, a wing damaged before and after, a car of no known team', () => {
    expect(keys(classes.routine)).toEqual(['0/20', '1/32', '2/35', '3/25', '3/35', '4/10', '5/20'].sort());
  });

  it('double stack box times come from the boxStop spans', () => {
    const [stack] = classes.doubleStacks;
    expect(stack).toBeDefined();
    expect(stack?.firstBoxExit).toBe((base(20) + 330) * 100);
    expect(stack?.secondBoxArrival).toBe((base(20) + 315) * 100);
    expect(stack?.secondBoxExit).toBe((base(20) + 350) * 100);
  });

  it('realism-hidden damage counts as routine (R52)', () => {
    expect(keys(classes.routine)).toContain('3/25');
    expect(keys(classes.unclassified)).not.toContain('3/25');
    expect(keys(classes.repair)).not.toContain('3/25');
  });

  it('a stop with damage unknown for another reason is unclassified, never routine or repair (review I7)', () => {
    expect(keys(classes.unclassified)).toEqual(['4/30']);
    expect(keys(classes.routine)).not.toContain('4/30');
    expect(keys(classes.repair)).not.toContain('4/30');
  });

  it('every stop lands in exactly one class', () => {
    const all = [...classes.routine, ...classes.penalty, ...classes.repair, ...classes.unclassified, ...classes.doubleStacks.map((d) => d.second)].map(key).sort();
    expect(all).toEqual(CASES.map((c) => `${c.car}/${c.lap}`).sort());
  });

  it('the same teammates without overlapping box spans are no double stack', () => {
    const apart = CASES.map((c) => (c.car === 1 && c.lap === 20 ? { ...c, box: [base(20) + 340, base(20) + 370] as const } : c));
    const result = stopClasses(sourceOf(apart), teamOf);
    expect(result.doubleStacks).toEqual([]);
    expect(keys(result.routine)).toContain('1/20');
  });
});
