// Roles (contract C17, C26, C39, C62c; race-model M1): which driver role a car's frame belongs to comes from one reader
// helper over the car-driver spans, closed (the projection) and open (the situation); no unit repeats it. `profileFor`
// gives the profile the view's association names for a role (`null`: none; a human role then reads driver defaults).
import { describe, expect, it } from 'vitest';
import { carId, type FrameNumber, type ProfilesView } from '@pitwall/domain';
import { driverRoleAt, profileFor, roleFramesOf } from '../../src/calc/roles.ts';
import type { FrameRange } from '../../src/calc/estimator-types.ts';
import type { MembershipSource } from '../../src/log/projection.ts';
import { START } from '../support/profile-values.ts';

const CAR_DRIVER = 'car-driver';

/** A car-driver span of `car`: `[start, end)`, open without `end` (C26). */
const span = (car: number, id: number, kind: 'ai' | 'human', start: number, end?: number) => ({
  machine: CAR_DRIVER,
  id,
  carId: carId(car),
  kind,
  start: start * 10,
  confirmed: true,
  detail: null,
  startFrame: start as FrameNumber,
  ...(end !== undefined && { end: end * 10, endFrame: end as FrameNumber }),
});

/**
 * Car 0: the AI drives frames 10–99, its human 100–249 (a handover), the AI again from 250 on (open); car 1: a human
 * from frame 10 on (open); car 2: no span. Another sub-machine's spans of car 0 are ignored.
 */
const SOURCE = {
  history: {
    spans: {
      [CAR_DRIVER]: [span(0, 0, 'ai', 10, 100), span(0, 1, 'human', 100, 250)],
      'car-location': [{ ...span(0, 0, 'ai', 0, 400), machine: 'car-location', kind: 'garage' }],
    },
  },
  situation: { weekendPhase: { kind: 'race', format: 'grandPrix' }, byMachine: { [CAR_DRIVER]: [span(0, 2, 'ai', 250), span(1, 0, 'human', 10)] } },
} as unknown as MembershipSource;

/** Whether `frame` lies in one of `ranges` (`to` excluded; no `to`: open). */
const inRanges = (ranges: readonly FrameRange[], frame: number): boolean => ranges.some((r) => r.from <= frame && (r.to === undefined || frame < r.to));

describe('driverRoleAt and roleFramesOf (C17, C26, C39)', () => {
  it.each([
    [0, 9, undefined],
    [0, 10, 'ai'],
    [0, 99, 'ai'],
    [0, 100, 'human'],
    [0, 249, 'human'],
    [0, 250, 'ai'],
    [0, 5000, 'ai'],
    [1, 10, 'human'],
    [1, 400, 'human'],
    [2, 50, undefined],
  ] as const)('driverRoleAt follows the car-driver spans across a handover: car %i, frame %i → %s', (car, frame, role) => {
    expect(driverRoleAt(SOURCE, carId(car), frame as FrameNumber)).toBe(role);
  });

  it('roleFramesOf: each car\'s AI and human frames, an open span without `to`', () => {
    expect(roleFramesOf(SOURCE, carId(0))).toEqual({ ai: [{ from: 10, to: 100 }, { from: 250 }], human: [{ from: 100, to: 250 }] });
    expect(roleFramesOf(SOURCE, carId(1))).toEqual({ ai: [], human: [{ from: 10 }] });
    expect(roleFramesOf(SOURCE, carId(2))).toEqual({ ai: [], human: [] });
  });

  it('roleFramesOf gives the same frames driverRoleAt answers, an open span included', () => {
    for (const car of [0, 1, 2].map(carId)) {
      const frames = roleFramesOf(SOURCE, car);
      for (let frame = 0; frame < 600; frame++) {
        const role = driverRoleAt(SOURCE, car, frame as FrameNumber);
        expect([inRanges(frames.ai, frame), inRanges(frames.human, frame)], `car ${car}, frame ${frame}`).toEqual([role === 'ai', role === 'human']);
      }
    }
  });
});

describe('profileFor (C62c)', () => {
  const view: ProfilesView = { snapshot: 'A', association: START, values: {} };

  it.each([
    [{ kind: 'track' }, 'track:3'],
    [{ kind: 'car', car: carId(1) }, 'car:1'],
    [{ kind: 'tyre', compound: 16 }, 'tyre:16'],
    [{ kind: 'aiDriver', car: carId(0) }, 'driver:ai:5'],
    [{ kind: 'humanDriver', car: carId(1) }, 'driver:person:alex'],
    // unassigned: the caller reads driver defaults
    [{ kind: 'humanDriver', car: carId(0) }, null],
    // a compound the session has not seen, a slot past the cars: no profile
    [{ kind: 'tyre', compound: 17 }, null],
    [{ kind: 'aiDriver', car: carId(7) }, null],
  ] as const)('the profile the association names for %o: %s', (role, expected) => {
    expect(profileFor(view, role)).toBe(expected);
  });
});
