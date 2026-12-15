// Builders and cases shared by the pit-loss-table gallery and its tests (test-phase file: the implementer does not edit it).
// The sample is the mockup's (docs/design/2026-11-06-sp4.1a/source-badge.html), Silverstone L23/52, our cars KUH (player)
// and LIN (teammate), with the conditions as `pitLosses.track` gives them after the simulator switch (Task F, B17): per
// condition the lane loss, the in-lap share and the mean stationary time of the player car's driver role, and the lane
// value's source (the `profile` variant, review A15).
import type { CarOverview, SessionInfo } from '@pitwall/contracts';
import { carId, feedId, known, toSessionTime, unknown } from '@pitwall/domain';
import type { EstimateSource, Known, Ms, PitCondition, PitLossEstimate, PitLossStop, PitLosses, UnknownReason } from '@pitwall/domain';
import type { GalleryEntry } from '../../kit/gallery-types.ts';
import type { widget } from './widget.ts';

const at = toSessionTime(1_380_000);
export const ms = (n: number): Known<Ms> => known(n, at);

/** A `cars.overview` entry with only the identity that matters here. */
export function overview(id: number, name: string): CarOverview {
  return {
    id: carId(id),
    identity: {
      name, teamId: 0, raceNumber: id + 1, nationality: 0, driverId: id, networkId: 255, myTeam: false,
      platform: 0, telemetryPublic: true, visibility: 'public',
    },
    timing: {} as CarOverview['timing'],
    tyres: { actualCompound: 'C3', visualCompound: 'medium', age: 10 },
    updatedAt: {},
  };
}

/** Car ids of the sample field. */
export const KUH = 0;
export const LIN = 1;
export const BOR = 2;
export const ANT = 3;
export const BEA = 4;
export const LAW = 5;
export const DOO = 6;
export const HAD = 7;

export const cars: CarOverview[] = [
  overview(KUH, 'Nikolas Kuhnlein'), overview(LIN, 'Mia Lindqvist'), overview(BOR, 'Gabriel Bortoleto'),
  overview(ANT, 'Kimi Antonelli'), overview(BEA, 'Oliver Bearman'), overview(LAW, 'Liam Lawson'),
  overview(DOO, 'Jack Doohan'), overview(HAD, 'Isack Hadjar'),
];

/** A `session.info` value: only the cars that are ours matter here (KUH the player, LIN the teammate; `null`: none). */
export const sessionInfo = (playerCar = KUH, teammateCar: number | null = LIN): SessionInfo =>
  ({
    feedId: feedId('gallery'), sessionUid: '1', playerCar: carId(playerCar),
    ...(teammateCar === null ? {} : { teammateCar: carId(teammateCar) }),
    realism: false,
  }) as SessionInfo;

/**
 * A lane value's source as `pit-losses` gives it (C43; review A15): the `profile` variant with the value's resolution
 * (declared, learned or overridden) and how much this race's stops moved it; the display only words it (C65).
 */
export const profileSource = (value: 'declared' | 'learned' | 'override'): EstimateSource => ({
  kind: 'profile',
  value,
  sessionShare: value === 'declared' ? 0 : 0.2,
  parts: { declared: 'track file', learned: '9 races · 6 stops this race', override: 'set by hand' }[value],
});
export const learned = profileSource('learned');
export const declared = profileSource('declared');
export const overridden = profileSource('override');

/** A value of the topic: known, or unknown for the reason. */
type Value = number | UnknownReason;
const value = (v: Value): Known<number> => (typeof v === 'number' ? known(v, at) : unknown(v));

/**
 * One condition as `pitLosses.track` gives it: the lane loss, the in-lap share (0..1) and the mean stationary time of the
 * player car's driver role, the lane value's source, the observed stops' count and median stationary time. `lossMs` (the
 * old whole loss, gone in Task Y) is set apart from every other value, so a table still reading it shows other numbers.
 */
export const estimate = (o: {
  laneMs: Value;
  share: Value;
  stationaryMeanMs: Value;
  sessionStops: number;
  source: EstimateSource;
  stationaryMedianMs?: Value;
}): PitLossEstimate => ({
  lossMs: ms(31_000),
  laneMs: value(o.laneMs),
  inLapShare: value(o.share),
  stationaryMeanMs: value(o.stationaryMeanMs),
  stationaryMedianMs: value(o.stationaryMedianMs ?? 'insufficientData'),
  sessionStops: o.sessionStops,
  source: o.source,
});

/** One stop of the session; a `noReference` stop has no loss. */
export const stop = (car: number, lap: number, lossMs: number | undefined, stationaryMs: number, use: PitLossStop['use'] = 'used', condition: PitCondition = 'green'): PitLossStop => ({
  carId: carId(car), lap, condition, lossMs: lossMs === undefined ? unknown('insufficientData') : ms(lossMs), stationaryMs, use,
});

/**
 * The first case's conditions: green's lane loss learned from earlier races, VSC's and SC's still declared (the track
 * file's); the mean stationary time the same in every condition (the player car's role's stop mixture).
 */
export const mockupConditions: PitLosses['conditions'] = {
  green: estimate({ laneMs: 17_900, share: 0.3, stationaryMeanMs: 2_700, sessionStops: 6, source: learned, stationaryMedianMs: 2_400 }),
  vsc: estimate({ laneMs: 10_800, share: 0.45, stationaryMeanMs: 2_700, sessionStops: 0, source: declared }),
  sc: estimate({ laneMs: 7_400, share: 0.55, stationaryMeanMs: 2_700, sessionStops: 0, source: declared }),
};

/** The mockup's six green stops, in lap order as the topic gives them. */
export const mockupStops: PitLossStop[] = [
  stop(DOO, 12, 19_800, 2_400), stop(LAW, 14, 20_900, 2_600), stop(LIN, 15, 20_000, 2_300),
  stop(BEA, 16, 20_400, 2_400), stop(ANT, 18, 20_100, 2_300), stop(BOR, 19, 20_600, 2_500),
];

export const losses = (conditions: PitLosses['conditions'] = mockupConditions, stops: PitLossStop[] = mockupStops): PitLosses => ({ conditions, stops });

/** Every condition with its lane loss, share and mean stationary time unknown for `reason`. */
const unknownConditions = (reason: UnknownReason): PitLosses['conditions'] => {
  const none = (sessionStops: number) => estimate({ laneMs: reason, share: reason, stationaryMeanMs: reason, sessionStops, source: declared });
  return { green: none(6), vsc: none(0), sc: none(0) };
};

const base = { cars, session: sessionInfo() };

/** The gallery's synthetic cases; the tests take them from here, since only the gallery imports gallery.ts (C69). */
export const cases = {
  // First case (the screenshot baseline; its name kept, so is the baseline file's): green's lane loss learned (no mark;
  // SOURCE in words), VSC's and SC's declared (their mark, muted); the six stops newest first, LIN ours.
  measured: { ...base, losses: losses() },
  // Before any learning run: every lane loss declared, every row muted, no stop yet.
  declaredOnly: {
    ...base,
    losses: losses({
      green: estimate({ laneMs: 18_400, share: 0.3, stationaryMeanMs: 2_700, sessionStops: 0, source: declared }),
      vsc: estimate({ laneMs: 10_800, share: 0.45, stationaryMeanMs: 2_700, sessionStops: 0, source: declared }),
      sc: estimate({ laneMs: 7_400, share: 0.55, stationaryMeanMs: 2_700, sessionStops: 0, source: declared }),
    }, []),
  },
  // The user overrode the green lane loss: its own mark and word.
  overridden: {
    ...base,
    losses: losses({ ...mockupConditions, green: estimate({ laneMs: 18_000, share: 0.3, stationaryMeanMs: 2_700, sessionStops: 6, source: overridden }) }),
  },
  // No profiles yet (the stop cost unknown, C3): every lane loss, share and mean stationary time the unknown mark; the
  // observed stops stay.
  noProfiles: { ...base, losses: losses(unknownConditions('notApplicable')) },
  // A stop without clean reference laps (HAD, lap 21): no loss (the unknown mark), the row faint with why on hover.
  noReferenceStop: { ...base, losses: losses(mockupConditions, [...mockupStops, stop(HAD, 21, undefined, 2_400, 'noReference')]) },
  // A stop that served a penalty (KUH, lap 22): its loss shown but faint, not counted, why on hover (R12).
  penaltyStop: { ...base, losses: losses(mockupConditions, [...mockupStops, stop(KUH, 22, 25_700, 7_500, 'penalty')]) },
  // Stops under VSC and SC this session, our player's among them.
  neutralisedStops: {
    ...base,
    losses: losses(mockupConditions, [...mockupStops, stop(ANT, 30, 13_100, 2_400, 'used', 'vsc'), stop(BEA, 31, 9_600, 2_500, 'used', 'sc'), stop(KUH, 31, 9_900, 2_300, 'used', 'sc')]),
  },
} satisfies NonNullable<GalleryEntry<typeof widget>['cases']>;

/** The gallery's fit sizes: the two minimums plus sizes just inside each mode (compact one column short of full, full
 *  taller than its minimum). */
export const fit = [
  { mode: 'compact', cols: 18, rows: 3 },
  { mode: 'compact', cols: 31, rows: 12 },
  { mode: 'full', cols: 32, rows: 13 },
  { mode: 'full', cols: 40, rows: 20 },
] satisfies NonNullable<GalleryEntry<typeof widget>['fit']>;
