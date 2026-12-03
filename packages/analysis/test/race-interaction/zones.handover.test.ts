// B7FIX finding 5 (C26: a fact's membership is at the frame it describes): a held zone lies on its follower's lap
// record, so its driver role is the role at that record's own frame, as fuel, pit-loss and pit-stop take a lap's role.
// On a handover lap whose record describes the very frame the human span opens on, the zone is the person's, never the
// AI driver's of the frame before.
import { carDriverSpans, carId, known, type MachineId, type Span } from '@pitwall/domain';
import type { DeepReadonly, Projection, SessionSlice } from '@pitwall/engine/readers';
import { describe, expect, it } from 'vitest';
import { heldZonesOf } from '../../src/race-interaction/held-zones.ts';
import { measureZones } from '../../src/race-interaction/zones.ts';
import { sliceOf } from '../../src/shared/slices/slice.ts';
import { chain } from '../mistakes/race.ts';
import { associationOf, CTX, PASS_TRACK, passProjection, type Trial } from './estimator-support.ts';

const AI = ['driver:ai:10', 'driver:ai:20', 'driver:ai:11', 'driver:ai:21', 'driver:ai:12', 'driver:ai:22'] as const;
const PERSON = 'driver:person:p1';
const ASSOCIATION = associationOf([...AI], [null, null, null, PERSON, null, null]);
/** Pair 1's follower. */
const FOLLOWER = 3;

const pass = (t: Trial): boolean => (t.lap + t.zone) % 4 === 0;

/** `projection` with car `car`'s car-driver spans replaced: AI from the start, human from frame `handover` on. */
function handedOver(projection: Projection, end: number, car: number, handover: number): Projection {
  const machine: MachineId = carDriverSpans.machine;
  const others = ((projection.spans[machine] ?? []) as Span[]).filter((s) => s.carId !== carId(car));
  const own = chain(machine, { car }, [
    { kind: 'ai', at: 0 },
    { kind: 'human', at: handover },
  ], end) as Span[];
  const spans = [...others, ...own].sort((a, b) => a.endFrame - b.endFrame);
  return { ...projection, spans: { ...projection.spans, [machine]: spans } };
}

const sliceOfRace = (projection: Projection): DeepReadonly<SessionSlice> =>
  sliceOf({
    ref: { sessionUid: 'handover' as never, weekendId: 'w-handover' },
    round: 'w-handover',
    feedCar: carId(0),
    kind: 'race',
    startedAt: '2026-11-20T18:00:00Z',
    projection,
    settings: { aiDifficulty: known(90, 0), equalCars: known(false, 0), totalLaps: known(8, 0), raceLength: 'unknown' },
    track: known(PASS_TRACK, 0),
    association: ASSOCIATION,
    gameVersion: null,
  }) as DeepReadonly<SessionSlice>;

describe("a held zone's driver role is the role at its follower lap's own frame (C26; B7FIX finding 5)", () => {
  it('on a handover lap whose record describes the frame the human span opens on, the zone is the person\'s', () => {
    const race = passProjection({ pairs: [{ advantageMs: 600, pass }, { advantageMs: 600, pass }, { advantageMs: 900, pass }], association: ASSOCIATION, laps: 8 });
    const all = heldZonesOf(race.projection, PASS_TRACK, {});
    const followers = all.filter((z) => z.follower === carId(FOLLOWER));
    // the handover at the frame of a middle held zone's follower lap: that lap's record describes the handover frame
    const frames = [...new Set(followers.map((z) => z.frame))].sort((a, b) => a - b);
    const handover = frames[Math.floor(frames.length / 2)] as number;
    expect(frames.length).toBeGreaterThan(2);

    const projection = handedOver(race.projection, race.end, FOLLOWER, handover);
    const held = heldZonesOf(projection, PASS_TRACK, {});
    const human = held.filter((z) => z.follower === carId(FOLLOWER) && z.frame >= handover).length;
    const ai = held.filter((z) => z.follower === carId(FOLLOWER) && z.frame < handover).length;
    // the handover lap itself holds a zone (else the test would not tell the two frames apart)
    expect(held.some((z) => z.follower === carId(FOLLOWER) && z.frame === handover)).toBe(true);
    expect(ai).toBeGreaterThan(0);

    const rows = measureZones(sliceOfRace(projection), CTX).rows;
    expect(rows.filter((r) => r.profile === PERSON).length).toBe(human);
    expect(rows.filter((r) => r.profile === 'driver:ai:21').length).toBe(ai);
  });
});
