// The field reference (race model Plan 2 Task L1; R42, R46, R49; math §3.2): per clean lap, the mean residual of the
// OTHER cars' clean laps outside warm-up windows that started within ± windowMs / 2 of it, with its SE; `aiOnly` keeps
// AI-driven laps only; no such lap → absent. Residuals are against each car's FULL learned prediction (R46).
import { carId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { FIELD_WINDOW_DEFAULT_MS, fieldReference, type LapResidual } from '../../src/shared/field-reference/index.ts';
import { fullResidualMs, lapFormulaMs, type LapState, type LapValues } from '../../src/shared/lap-formula/index.ts';

const WINDOW = FIELD_WINDOW_DEFAULT_MS;

const r = (car: number, lap: number, startAt: number, residualMs: number, o: Partial<Pick<LapResidual, 'clean' | 'ai' | 'warmup'>> = {}): LapResidual => ({
  car: carId(car),
  lap,
  startAt,
  residualMs,
  clean: o.clean ?? true,
  ai: o.ai ?? true,
  warmup: o.warmup ?? false,
});

describe('fieldReference (R42)', () => {
  it('the window default is a few minutes (R42)', () => {
    expect(FIELD_WINDOW_DEFAULT_MS).toBe(180_000);
  });

  it('fieldReference leaves the lap’s own car and warm-up laps out', () => {
    const laps = [
      r(0, 5, 500_000, 1000),
      r(0, 6, 590_000, 900), // own car, inside the window
      r(1, 5, 510_000, 100),
      r(2, 5, 520_000, 300),
      r(3, 5, 505_000, 5000, { warmup: true }), // a warm-up lap
      r(4, 5, 530_000, 7000, { clean: false }), // not clean
      r(5, 5, 700_000, 9999), // outside ± 90 s
    ];
    const ref = fieldReference(laps, WINDOW, { aiOnly: false }).get('0/5');
    expect(ref?.n).toBe(2);
    expect(ref?.refMs).toBeCloseTo(200, 9);
  });

  it('a lap that is not clean gets no reference', () => {
    const laps = [r(0, 5, 500_000, 0, { clean: false }), r(1, 5, 510_000, 100), r(2, 5, 520_000, 300)];
    expect(fieldReference(laps, WINDOW, { aiOnly: false }).has('0/5')).toBe(false);
  });

  it('the reference widens with fewer laps', () => {
    const own = r(0, 1, 1_000_000, 0);
    const many = [own, ...Array.from({ length: 8 }, (_, i) => r(i + 1, 1, 1_000_000 + i * 1000, i % 2 === 0 ? 100 : -100))];
    const few = [own, r(1, 1, 1_000_000, 100), r(2, 1, 1_001_000, -100)];
    const seMany = fieldReference(many, WINDOW, { aiOnly: false }).get('0/1')?.se;
    const seFew = fieldReference(few, WINDOW, { aiOnly: false }).get('0/1')?.se;
    expect(seMany).toBeGreaterThan(0);
    expect(seFew).toBeGreaterThan(seMany as number);
  });

  it('gives nothing for an empty window', () => {
    const laps = [r(0, 1, 0, 50), r(1, 9, 1_000_000, 100), r(2, 9, 1_010_000, 300)];
    const refs = fieldReference(laps, WINDOW, { aiOnly: false });
    expect(refs.has('0/1')).toBe(false);
    expect(refs.has('1/9')).toBe(true);
  });

  it('with aiOnly holds no human lap', () => {
    const laps = [r(0, 3, 300_000, 400, { ai: false }), r(1, 3, 301_000, 100), r(2, 3, 302_000, 300), r(3, 3, 303_000, 800, { ai: false })];
    const ai = fieldReference(laps, WINDOW, { aiOnly: true });
    expect(ai.has('0/3')).toBe(false);
    expect(ai.has('3/3')).toBe(false);
    expect(ai.get('1/3')?.n).toBe(1);
    expect(ai.get('1/3')?.refMs).toBeCloseTo(300, 9);
    const all = fieldReference(laps, WINDOW, { aiOnly: false });
    expect(all.get('1/3')?.n).toBe(3);
    expect(all.get('1/3')?.refMs).toBeCloseTo((400 + 300 + 800) / 3, 9);
  });

  it('a car without a LapResidual leaves the reference (R49)', () => {
    // Car 9 ran in the window but has no learned values in the view, so no LapResidual: only cars 2 and 3 count for car 1.
    const laps = [r(1, 4, 400_000, 0), r(2, 4, 401_000, 100), r(3, 4, 402_000, 300)];
    const refs = fieldReference(laps, WINDOW, { aiOnly: false });
    expect(refs.get('1/4')?.n).toBe(2);
    expect(refs.get('1/4')?.refMs).toBeCloseTo(200, 9);
    expect([...refs.keys()].some((k) => k.startsWith('9/'))).toBe(false);
  });

  it('a slow person’s full residual is near 0, so it does not shift the reference (R46)', () => {
    // A session whose field runs 0.3 % above its learned values (the level). The person's learned driver value is 2 %
    // slower than the AI field's; each lap is its car's learned prediction + the level + a little noise.
    const base: LapValues = {
      baseMs: 96_000,
      fieldLevel: 0,
      evolution: 0,
      car: 0,
      driver: 0,
      difficulty: -0.0008,
      raceMode: 0,
      freshOffset: 0,
      lossCurveMs: [135, 270, 405, 540, 675, 900, 1350], // a straight 45 ms per % (R80: scale × curve)
      lossScale: 1,
      warmupMs: [0, 0],
      fuelEffectMsPerKg: 20,
    };
    const person: LapValues = { ...base, driver: 0.02 };
    const ai: LapState = { progressLaps: 10, fuelKg: 50, setAgeLaps: 8, wearPct: 10, difficulty: 95, race: false };
    const human: LapState = { ...ai, difficulty: null };
    const level = 0.003 * 96_000;
    const noise = [40, -40, 20, -20];
    const aiLaps = noise.map((e, i) => r(i + 1, 10, 1_000_000 + i * 1000, fullResidualMs(lapFormulaMs(base, ai) + level + e, base, ai)));
    const personMs = lapFormulaMs(person, human) + level + 30;
    const personLap = r(0, 10, 1_002_500, fullResidualMs(personMs, person, human), { ai: false });
    expect(Math.abs(personLap.residualMs - level)).toBeLessThan(50);
    const without = fieldReference(aiLaps, WINDOW, { aiOnly: false }).get('1/10')?.refMs as number;
    const withPerson = fieldReference([...aiLaps, personLap], WINDOW, { aiOnly: false }).get('1/10')?.refMs as number;
    expect(Math.abs(withPerson - without)).toBeLessThan(20);
    // Against raw lap times the person's 2 % (1 920 ms) would shift a four-lap mean by about 480 ms.
  });
});
