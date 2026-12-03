// The per-setting path respects the cut (CHECKRUN; spec §2, R44; review N3; plan M7a step 3: "`raceLengthBetween` once
// per key over every profile (a driver entry's AI one in the AI stage over AI drivers, the defaults one in the human
// stage over persons)"). The human stage's statistic holds every car's role frames as reference context (B12FIX), so a
// per-setting estimator's `estimateGroup` there names the AI drivers too; what the human stage learns from it (each
// setting's data-only groups, `raceLengthBetween`, `settingPool*`) is the persons' and driver defaults' only, so the AI
// drivers in a session change none of it, and the persons in a session change no AI value.
//
// The held-out run on the check data stopped here (`driver:ai:165|incident-rates.retirement#mediumLong: a rate's
// setting group without its τs`): the human stage's rate groups named an AI driver, whose τs the stage never learns.
// Toy estimators of the same shape (a driver count toy for the rate, kind 1, per setting) so the tests stay fast.
// Synthetic sessions only, no data dir, no profile file, no storage (C84); no research number pinned: each mixed run is
// compared with the same sessions holding only one stage's drivers.
import { describe, expect, it } from 'vitest';
import type { EntryKey, ProfileId, RaceLength } from '@pitwall/domain';
import type { ProfileValues } from '@pitwall/engine/readers';
import { runChain, type ChainInput, type ChainResult } from '../../../src/profiles/learn/chain.ts';
import { AI, chainInput, countLaps, entry, laps, PERSON, rateToy, toySession, toy, type ToySlot } from './support.ts';

const DEFAULTS: ProfileId = 'driver:defaults';
const AI_POP: ProfileId = 'driver:ai-population';

/** Every profile's learned numbers (value and total) of the keys that start with `prefix`. */
const numbersOf = (values: ProfileValues, profiles: readonly ProfileId[], prefix: EntryKey): Record<string, [number, number]> => {
  const out: Record<string, [number, number]> = {};
  for (const p of profiles) {
    for (const [k, v] of Object.entries(values[p] ?? {})) {
      if (!k.startsWith(prefix)) continue;
      out[`${p}|${k}`] = [v.value.known ? v.value.value : Number.NaN, v.total];
    }
  }
  return out;
};

const expectSame = (a: Record<string, [number, number]>, b: Record<string, [number, number]>): void => {
  expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
  expect(Object.keys(a).length).toBeGreaterThan(0);
  for (const [k, [value, total]] of Object.entries(a)) {
    const [v2, t2] = b[k] as [number, number];
    expect(value, `${k} value`).toBeCloseTo(v2, 12);
    expect(total, `${k} total`).toBeCloseTo(t2, 12);
  }
};

// ---------------------------------------------------------------------------------------------------------------------
// A per-setting driver rate (the shape of `incident-rates.retirement`, the crash on the check data: a kind-1 count
// entry of every driver, `conditions: ['raceLength']`), as a count toy so the test runs fast

const RETIREMENT_KEY = 'toy.retirement';
const RATE_EST = 'toy-retirement';

const rateEntry = () =>
  entry(RETIREMENT_KEY, 'driver', { estimator: RATE_EST, kind: 1, unit: 'perLap', conditions: ['raceLength'], value: 0.05, spread: 0.05, range: [0, 1] });

/** Races of two settings, each with three AI drivers and (optionally) a person: their laps the exposure, a few events each. */
const rateSessions = (o: { ai: boolean; person: boolean }) => {
  const settings: readonly { rl: RaceLength; n: number; laps: number }[] = [
    { rl: 'full', n: 4, laps: 30 },
    { rl: 'mediumLong', n: 3, laps: 20 },
  ];
  let uid = 1;
  return settings.flatMap(({ rl, n, laps: count }) =>
    Array.from({ length: n }, (_, j) => {
      const slots: ToySlot[] = [
        ...AI.map((ai, k) => (o.ai ? { ai, laps: countLaps(count, (j + k) % 3) } : { laps: [] })),
        ...(o.person ? [{ human: PERSON, laps: countLaps(count, 1 + (j % 2)) }] : []),
      ];
      return toySession({ uid: uid++, kind: 'race', raceLength: rl, slots });
    }),
  );
};

const rateInput = (o: { ai: boolean; person: boolean }): ChainInput =>
  chainInput({ estimators: [rateToy({ id: RATE_EST, key: RETIREMENT_KEY, log: [], who: 'driver' })], sessions: rateSessions(o), entries: [rateEntry()] });

describe('the per-setting rate path respects the cut (CHECKRUN; R44, R68, N3)', () => {
  it('a session with AI drivers and a person runs through both stages: the human stage fits no AI driver\'s rate group', () => {
    expect(() => runChain(rateInput({ ai: true, person: true }))).not.toThrow();
  });

  it("the person's and driver defaults' rates are those of the same races without the AI drivers", () => {
    const mixed: ChainResult = runChain(rateInput({ ai: true, person: true }));
    const alone: ChainResult = runChain(rateInput({ ai: false, person: true }));
    expectSame(numbersOf(mixed.values, [PERSON, DEFAULTS], RETIREMENT_KEY), numbersOf(alone.values, [PERSON, DEFAULTS], RETIREMENT_KEY));
  });

  it("the AI drivers' and their population's rates are those of the same races without the person", () => {
    const mixed: ChainResult = runChain(rateInput({ ai: true, person: true }));
    const alone: ChainResult = runChain(rateInput({ ai: true, person: false }));
    const profiles = [...AI, AI_POP];
    expectSame(numbersOf(mixed.values, profiles, RETIREMENT_KEY), numbersOf(alone.values, profiles, RETIREMENT_KEY));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// A per-setting normal value: a driver toy (review N3 for the human stage's `raceLengthBetween`)

const TOY_KEY = 'toy.drive';

/** Races of two settings: the AI drivers 40 ms slower in short races than in full ones, the person the same in both. */
const toySessions = (o: { ai: boolean }) => {
  const settings: readonly { rl: RaceLength; n: number; aiPace: number }[] = [
    { rl: 'full', n: 5, aiPace: 1000 },
    { rl: 'short', n: 5, aiPace: 1040 },
  ];
  let uid = 1;
  return settings.flatMap(({ rl, n, aiPace }) =>
    Array.from({ length: n }, () => {
      const slots: ToySlot[] = [
        ...AI.map((ai, k) => (o.ai ? { ai, laps: laps(6, aiPace + 7 * k, 2) } : { laps: [] })),
        { human: PERSON, laps: laps(6, 1010, 2) },
      ];
      return toySession({ uid: uid++, kind: 'race', raceLength: rl, slots });
    }),
  );
};

const toyRun = (o: { ai: boolean }): ChainResult =>
  runChain(
    chainInput({
      estimators: [toy({ id: 'toy-drive', key: TOY_KEY, who: 'driver', log: [], perSetting: true })],
      sessions: toySessions(o),
      entries: [entry(TOY_KEY, 'driver', { estimator: 'toy-drive', conditions: ['raceLength'], range: [500, 1500] })],
    }),
  );

describe('the per-setting normal path respects the cut (CHECKRUN; R44, R68, N3)', () => {
  it("driver defaults' raceLengthBetween and the person's settings are those of the same races without the AI drivers", () => {
    const mixed = toyRun({ ai: true });
    const alone = toyRun({ ai: false });
    // the human stage's raceLengthBetween learns over persons only: the AI drivers' setting spread moves none of it
    expectSame(numbersOf(mixed.values, [DEFAULTS], `${TOY_KEY}.raceLengthBetween`), numbersOf(alone.values, [DEFAULTS], `${TOY_KEY}.raceLengthBetween`));
    expectSame(numbersOf(mixed.values, [PERSON], TOY_KEY), numbersOf(alone.values, [PERSON], TOY_KEY));
  });
});
