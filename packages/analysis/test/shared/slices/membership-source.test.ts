// B8FIX (C43: one owner): the slice's membership source for `dryLaps` (its projection, and as its situation the open
// car-driver spans its role frames carry) lives once, in `shared/slices/`; fuel, wear-factors and tyre-pace read it
// there, none keeps its own copy.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { carDriverSpans, carId, known, unknown, type FrameNumber, type SessionUid, type Span } from '@pitwall/domain';
import { roleFramesOf, type DeepReadonly, type SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { history } from '../../../../../test-support/builders/index.ts';
import * as slices from '../../../src/shared/slices/index.ts';

const span = (slot: number, kind: 'ai' | 'human', from: number, to: number): Span => ({
  machine: carDriverSpans.machine,
  id: 0,
  carId: carId(slot),
  kind,
  start: from,
  end: to,
  confirmed: true,
  detail: undefined,
  startFrame: from as FrameNumber,
  endFrame: to as FrameNumber,
});

const storedSlice = (): DeepReadonly<SessionSlice> =>
  slices.sliceOf({
    ref: { sessionUid: 's' as SessionUid, weekendId: 'w' },
    round: 'w',
    feedCar: carId(0),
    kind: 'race',
    startedAt: '2026-11-01T10:00:00Z',
    projection: history({ spans: { [carDriverSpans.machine]: [span(0, 'ai', 0, 500), span(1, 'ai', 0, 200), span(1, 'human', 200, 500)] } }),
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(5, 0), raceLength: 'unknown' },
    track: unknown('notApplicable'),
    association: { track: 'track:1', car: ['car:0', 'car:1'], tyre: {}, aiDriver: ['driver:ai:1', 'driver:ai:2'], humanDriver: [null, null] },
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;

type Source = Parameters<typeof roleFramesOf>[0];
const sourceOf = (slice: DeepReadonly<SessionSlice>): Source => {
  const f = (slices as Record<string, unknown>).membershipSourceOf as ((s: DeepReadonly<SessionSlice>) => Source) | undefined;
  if (typeof f !== 'function') throw new Error('shared/slices exports no membershipSourceOf');
  return f(slice);
};

describe('the slice membership source lives in shared/slices (C43; B8FIX)', () => {
  it('a stored slice (every span closed): the role frames read from it are the slice\'s', () => {
    const slice = storedSlice();
    for (const r of slice.roleFrames) expect(roleFramesOf(sourceOf(slice), r.car)).toEqual({ ai: r.ai, human: r.human });
  });

  it('a running slice (its role frames carry open spans): the open spans are in the source too', () => {
    const stored = storedSlice();
    const running = { ...stored, projection: { ...stored.projection, spans: { [carDriverSpans.machine]: [span(1, 'ai', 0, 200)] } }, roleFrames: [
      { car: carId(0), ai: [{ from: 0 }], human: [] },
      { car: carId(1), ai: [{ from: 0, to: 200 }], human: [{ from: 200 }] },
    ] } as unknown as DeepReadonly<SessionSlice>;
    for (const r of running.roleFrames) expect(roleFramesOf(sourceOf(running), r.car)).toEqual({ ai: r.ai, human: r.human });
  });

  it('fuel keeps no copy of its own', () => {
    const fuel = readFileSync(fileURLToPath(new URL('../../../src/fuel/estimators.ts', import.meta.url)), 'utf8');
    expect(fuel).not.toMatch(/function membershipSourceOf|const membershipSourceOf/);
  });
});
