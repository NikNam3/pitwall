// The closure check's model on learned values (`learnedModel`; R92; simulator switch Task B open question 3, ruled b):
// an inter or wet lap reads the medium's slick values through the wet term, so the closure's model of a session gives
// its inter laps the session's medium (the slick the slice ran as the medium) and never the inter profile's own values.
import { describe, expect, it } from 'vitest';
import { ActualCompound, carId, type EntryKey, type ProfileId, type ProfileValue } from '@pitwall/domain';
import type { ReadValue } from '@pitwall/engine/readers';
import { ALL_ENTRIES } from '../../../src/shared/entries/index.ts';
import { learnedModel } from '../../../src/shared/closure/learned.ts';
import { tyreCodeOf } from '../../../src/shared/race-model/roles.ts';
import { pv } from '../../../../engine/test/support/profile-values.ts';
import { raceSlice } from './support.ts';

const INTER: ProfileId = 'tyre:inter-own';

/** The tyre values a lap reads (`lapValuesFrom`'s tyre part), planted per tyre profile; every other value 1. */
const TYRE_KEYS = ['tyre-pace.freshOffset', 'tyre-pace.lossScale', 'tyre-warmup.lap1', 'tyre-warmup.lap2'] as const;
const planted = (base: number): Record<string, number> => Object.fromEntries(TYRE_KEYS.map((k, i) => [k, base + i]));

describe("the closure's model: an inter lap reads the session's medium (R92)", () => {
  const base = raceSlice({ raceLength: 'unknown' });
  const interCode = tyreCodeOf(ActualCompound.inter);
  const mediumCode = tyreCodeOf(ActualCompound.C3);
  if (interCode === undefined || mediumCode === undefined) throw new Error('no game code of the inter or C3');
  // the simulated race runs C3 as its medium (every lap and stint); the association also names an inter profile
  const slice = { ...base, association: { ...base.association, tyre: { ...base.association.tyre, [interCode]: INTER } } };
  const medium = base.association.tyre[mediumCode] as ProfileId;
  const values: Record<ProfileId, Record<string, number>> = { [medium]: planted(10), [INTER]: planted(50) };
  const read: ReadValue = (profile, key): ProfileValue => pv(values[profile]?.[key] ?? 1, 0);
  const model = learnedModel(slice, read, ALL_ENTRIES.map((e) => e.key as EntryKey));

  it('an inter lap is known, its tyre values the medium’s (as the C3 lap’s), never the inter profile’s own', () => {
    const inter = model.values(carId(0), 'ai', ActualCompound.inter);
    const slick = model.values(carId(0), 'ai', ActualCompound.C3);
    if (!inter.known) throw new Error(`the inter lap is unknown: ${inter.reason}`);
    if (!slick.known) throw new Error(`the C3 lap is unknown: ${slick.reason}`);
    const m = values[medium] as Record<string, number>;
    expect(inter.value.freshOffset).toBe(m['tyre-pace.freshOffset']);
    expect(inter.value.lossScale).toBe(m['tyre-pace.lossScale']);
    expect(inter.value.warmupMs).toEqual([m['tyre-warmup.lap1'], m['tyre-warmup.lap2']]);
    expect({ ...inter.value, start: null }).toEqual({ ...slick.value, start: null });
  });
});
