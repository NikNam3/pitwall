// Which laps are dry (race model Plan 2 Task L1; R19, R23, R31; math §7.5; review I14): every weather record up to the
// lap's last frame is known and neither lightRain, heavyRain nor storm, and no AI-driven car is on an inter or wet at any
// frame of the lap; in a lobby without AI cars the weather alone decides. Unknown weather is not dry (C3). The driver
// role comes from the car-driver spans (C26, `driverRoleAt`). Laps of 100 s; lap n of every car completes at
// n × 100 s on frame n × 1000, so it covers frames ((n − 1) × 1000, n × 1000].
import { carId, known, unknown, type ActualCompound, type LapRecord, type Span, type Weather, type WeatherRecord } from '@pitwall/domain';
import type { MembershipSource } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { history, lap } from '../../../../../test-support/builders/index.ts';
import { dryLap } from '../../../src/shared/slices/index.ts';

const LAP_MS = 100_000;
const FRAMES_PER_LAP = 1000;
const LAPS = 8;

/** Laps 1–8 of `car`, on `compound(n)` (slick C3 unless given). */
function carLaps(car: number, compound: (n: number) => ActualCompound = () => 'C3'): LapRecord[] {
  return Array.from({ length: LAPS }, (_, i) => {
    const n = i + 1;
    const c = compound(n);
    const visual = c === 'inter' ? 'inter' : c === 'wet' ? 'wet' : 'soft';
    return lap({ carId: carId(car), lapNumber: n, lapTimeMs: LAP_MS, completedAt: n * LAP_MS, frame: n * FRAMES_PER_LAP, actualCompound: c, visualCompound: visual });
  });
}

/** A weather record on `frame` (race clock = frame × 100 ms). */
const weather = (frame: number, w: Weather | null): WeatherRecord => ({
  frame,
  at: frame * 100,
  weather: w === null ? unknown('notReceived') : known(w, frame * 100),
  trackTempC: known(30, frame * 100),
  airTempC: known(25, frame * 100),
});

/** A car-driver span of `car` over the whole session (frames 0 to 100 000). */
const driver = (car: number, kind: 'ai' | 'human'): Span => ({
  machine: 'car-driver',
  id: 0,
  carId: carId(car),
  kind,
  start: 0,
  end: 10_000_000,
  confirmed: true,
  detail: null,
  startFrame: 0,
  endFrame: 100_000,
});

const sourceOf = (laps: LapRecord[], records: WeatherRecord[], roles: Span[]): MembershipSource => ({
  history: history({ laps, weather: records, spans: { 'car-driver': roles } }),
});

/** The lap `n` of `car` in `source`. */
const lapOf = (source: MembershipSource, car: number, n: number): LapRecord =>
  source.history.laps.find((l) => l.carId === carId(car) && l.lapNumber === n) as LapRecord;

describe('dryLap: the weather (R19, R23; review I14)', () => {
  it('the first lap after the first light-rain record is not dry; a lap after the rain stopped is still not dry', () => {
    // Clear from frame 0, light rain from frame 2500 (inside lap 3), overcast from frame 5500 (inside lap 6).
    const records = [weather(0, 'clear'), weather(2500, 'lightRain'), weather(5500, 'overcast')];
    const source = sourceOf(carLaps(0), records, [driver(0, 'ai')]);
    expect(dryLap(lapOf(source, 0, 1), records, source)).toBe(true);
    expect(dryLap(lapOf(source, 0, 2), records, source)).toBe(true);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(false); // the lap the rain began in
    expect(dryLap(lapOf(source, 0, 4), records, source)).toBe(false); // the first lap after it
    expect(dryLap(lapOf(source, 0, 7), records, source)).toBe(false); // after the rain stopped
  });

  it.each(['heavyRain', 'storm'] as const)('%s up to the lap makes it not dry', (w) => {
    const records = [weather(0, 'clear'), weather(1500, w)];
    const source = sourceOf(carLaps(0), records, [driver(0, 'ai')]);
    expect(dryLap(lapOf(source, 0, 1), records, source)).toBe(true);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(false);
  });

  it('no weather records: no dry lap', () => {
    const source = sourceOf(carLaps(0), [], [driver(0, 'ai')]);
    for (let n = 1; n <= LAPS; n++) expect(dryLap(lapOf(source, 0, n), [], source)).toBe(false);
  });

  it('unknown weather up to the lap is not dry (C3)', () => {
    const records = [weather(0, null), weather(2500, 'clear')];
    const source = sourceOf(carLaps(0), records, [driver(0, 'ai')]);
    expect(dryLap(lapOf(source, 0, 1), records, source)).toBe(false);
    expect(dryLap(lapOf(source, 0, 5), records, source)).toBe(false);
  });

  it('a weather record after the lap does not decide it', () => {
    const records = [weather(0, 'clear'), weather(6500, 'lightRain')];
    const source = sourceOf(carLaps(0), records, [driver(0, 'ai')]);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(true);
  });
});

describe('dryLap: the AI field’s tyres (R19)', () => {
  it('a session under overcast with the AI field on inters is not dry (R19)', () => {
    const records = [weather(0, 'overcast')];
    const laps = [...carLaps(0), ...carLaps(1, () => 'inter'), ...carLaps(2, () => 'inter')];
    const source = sourceOf(laps, records, [driver(0, 'human'), driver(1, 'ai'), driver(2, 'ai')]);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(false); // the human's slick lap too
    expect(dryLap(lapOf(source, 1, 3), records, source)).toBe(false);
  });

  it('the same session with the AI field on slicks is dry', () => {
    const records = [weather(0, 'overcast')];
    const laps = [...carLaps(0), ...carLaps(1), ...carLaps(2)];
    const source = sourceOf(laps, records, [driver(0, 'human'), driver(1, 'ai'), driver(2, 'ai')]);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(true);
    expect(dryLap(lapOf(source, 1, 3), records, source)).toBe(true);
  });

  it('an AI car on a wet makes the laps it overlaps not dry', () => {
    const records = [weather(0, 'clear')];
    const laps = [...carLaps(0), ...carLaps(1, () => 'wet')];
    const source = sourceOf(laps, records, [driver(0, 'ai'), driver(1, 'ai')]);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(false);
  });

  it('an AI car on inters only on lap 6 leaves lap 3 dry and makes lap 6 not dry', () => {
    const records = [weather(0, 'clear')];
    const laps = [...carLaps(0), ...carLaps(1, (n) => (n === 6 ? 'inter' : 'C3'))];
    const source = sourceOf(laps, records, [driver(0, 'human'), driver(1, 'ai')]);
    expect(dryLap(lapOf(source, 0, 3), records, source)).toBe(true);
    expect(dryLap(lapOf(source, 0, 6), records, source)).toBe(false);
  });

  it('a human’s inter lap in a dry session: dryLap is true for the others’ laps', () => {
    const records = [weather(0, 'clear')];
    const laps = [...carLaps(0, () => 'inter'), ...carLaps(1), ...carLaps(2)];
    const source = sourceOf(laps, records, [driver(0, 'human'), driver(1, 'ai'), driver(2, 'ai')]);
    for (const car of [1, 2]) for (let n = 1; n <= LAPS; n++) expect(dryLap(lapOf(source, car, n), records, source), `car ${car} lap ${n}`).toBe(true);
  });

  it('a lobby without AI cars: the weather alone decides', () => {
    const roles = [driver(0, 'human'), driver(1, 'human'), driver(2, 'human')];
    const laps = [...carLaps(0, () => 'inter'), ...carLaps(1, () => 'wet'), ...carLaps(2)];
    const clear = [weather(0, 'clear')];
    const dry = sourceOf(laps, clear, roles);
    expect(dryLap(lapOf(dry, 2, 3), clear, dry)).toBe(true);
    expect(dryLap(lapOf(dry, 0, 3), clear, dry)).toBe(true);
    const rain = [weather(0, 'lightRain')];
    const wet = sourceOf(laps, rain, roles);
    expect(dryLap(lapOf(wet, 2, 3), rain, wet)).toBe(false);
  });
});
