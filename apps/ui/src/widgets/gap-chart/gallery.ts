// Gallery declaration of the gap-chart display (spec 9.1). Test-phase file: the implementer does not edit it.
// No realism-hidden case: the gapper is computed from mini-sector crossings, which realism mode does not hide.
import type { CarOverview, SessionInfo } from '@pitwall/contracts';
import { carId, feedId } from '@pitwall/domain';
import type { GapperLines, SessionState } from '@pitwall/domain';
import { known, unknown } from '@pitwall/domain';
import type { GalleryEntry } from '../../kit/gallery-types.ts';
import { ghostLinesOf, KUH, rejoinOf, ZHO } from './fixtures.ts';
import type { widget } from './widget.ts';

type Car = { id: number; name: string; teamId: number; raceNumber: number };

// player KUH (id 0) and teammate ZHO (id 1) of team 7, then the other teams
const CARS: Car[] = [
  { id: 0, name: 'Kuhnlein', teamId: 7, raceNumber: 44 },
  { id: 1, name: 'Zhou', teamId: 7, raceNumber: 24 },
  { id: 2, name: 'Verstappen', teamId: 2, raceNumber: 1 },
  { id: 3, name: 'Norris', teamId: 8, raceNumber: 4 },
  { id: 4, name: 'Piastri', teamId: 8, raceNumber: 81 },
  { id: 5, name: 'Leclerc', teamId: 1, raceNumber: 16 },
];

/** Only identity and id matter to the display; the rest of an overview is irrelevant here. */
const overview = (c: Car): CarOverview => ({
  id: carId(c.id),
  identity: {
    name: c.name, teamId: c.teamId, raceNumber: c.raceNumber, nationality: 0, driverId: c.id,
    networkId: 255, myTeam: false, platform: 0, telemetryPublic: true,
    visibility: 'public',
  } as unknown as CarOverview['identity'],
  timing: {} as CarOverview['timing'],
  tyres: {} as CarOverview['tyres'],
  updatedAt: {},
});
const cars = CARS.map(overview);

const sessionInfo = {
  feedId: feedId('gallery'),
  sessionUid: '1',
  playerCar: carId(0),
  teammateCar: carId(1),
  session: { totalLaps: 12 } as unknown as SessionState,
  realism: false,
} as unknown as SessionInfo;

/** One car of the window. */
type Line = GapperLines['cars'][number];
const entry = (id: number, points: Line['points'], now: Line['now']): Line => ({ carId: carId(id), points, now });

/**
 * Gap in ms per lap, one point at each line: `step` ms more each lap, plus `jump.ms` from lap `jump.at` on, so the
 * lines fan out. With `nowLap` the car is that far into its current lap and has a live point there on the same trend;
 * without it the car has just crossed the line (no live point).
 */
const line = (id: number, laps: number, step: number, jump?: { at: number; ms: number }, nowLap?: number): Line => {
  const gapAt = (lap: number) => step * lap + (jump !== undefined && lap >= jump.at ? jump.ms : 0);
  return entry(
    id,
    Array.from({ length: laps }, (_, i) => ({ lap: i + 1, gapMs: gapAt(i + 1) })),
    nowLap === undefined ? unknown('notApplicable') : known({ lap: nowLap, gapMs: Math.round(gapAt(nowLap)) }, 0),
  );
};

/** Live, mid-lap: the leader 60 % into lap 13, each car behind it a little less far. */
const liveLap = (rank: number) => 12.6 - 0.03 * rank;

/** The six cars in running order (VER, NOR, LEC, KUH, PIA, ZHO), 12 laps and a live point each; `steps[rank]` per car. */
const liveField = (steps: number[], jump?: { at: number; ms: number }) =>
  [2, 3, 5, 0, 4, 1].map((id, rank) => line(id, 12, steps[rank] ?? 0, jump, liveLap(rank)));

/**
 * The window's car at mini-sector resolution: per lap before `fineFrom` one point at the line, from there on a point per
 * mini-sector crossing (x = laps + segment / 50), on the trend `step` ms per lap.
 */
const segLine = (id: number, laps: number, step: number, nowLap: number, fineFrom = laps - 2): Line => {
  const gapAt = (lap: number) => Math.round(step * lap);
  const xs: number[] = [];
  for (let lap = 1; lap <= laps; lap++) {
    if (lap < fineFrom) xs.push(lap);
    else for (let seg = 0; seg < 50; seg += 5) xs.push(lap + seg / 50);
  }
  return entry(
    id,
    xs.filter((x) => x <= nowLap).map((x) => ({ lap: x, gapMs: gapAt(x) + Math.round(40 * Math.sin(x * 9)) })),
    known({ lap: nowLap, gapMs: gapAt(nowLap) }, 0),
  );
};

const lines = (over: Partial<GapperLines> = {}): GapperLines => ({
  reference: { kind: 'leaderAverage', carId: unknown('notApplicable') },
  origin: known({ kind: 'lightsOut' }, 0),
  referenceLapMs: known(105_120, 0),
  cars: liveField([0, 300, 600, 900, 1100, 1500]),
  phases: [],
  ...over,
});

/** A phase of the gapper in the leader's progress (completed laps plus the part lap); without `toLap` it is still open. */
const phase = (kind: GapperLines['phases'][number]['kind'], fromLap: number, toLap?: number): GapperLines['phases'][number] => ({
  kind, fromLap, toLap: toLap === undefined ? unknown('notApplicable') : known(toLap, 0),
});

const bunch = { at: 8, ms: -4000 };
const base = { gapper: lines(), cars, session: sessionInfo };

/** Synthetic cases and fit expectations for `gap-chart`. */
const gallery: GalleryEntry<typeof widget> = {
  moments: ['raceSingaporeEnd.chequered'],
  cases: {
    // an SC band across laps 5 to 7: the field bunches, every car gains 4 s from lap 8 on; every car has just crossed
    // the line, so no line has a live segment
    safetyCarBand: {
      ...base,
      gapper: lines({
        cars: [line(2, 12, 0, bunch), line(3, 12, 300, bunch), line(5, 12, 600, bunch), line(0, 12, 900, bunch), line(4, 12, 1100, bunch), line(1, 12, 1500, bunch)],
        phases: [phase('SC', 5, 7)],
      }),
    },
    // default reference; our car white and thicker, the teammate dashed, McLaren's second car dashed; mid-lap, so each
    // line runs dotted from lap 12 to its live point
    greenFlag: base,
    // the window: our two cars and three rivals within the gap window (the rest of the field is not drawn); every
    // rival grey, ours white; per-segment points over the last laps, one point per lap before
    windowOfFive: {
      ...base,
      gapper: lines({
        cars: [segLine(2, 12, 0, 12.6), segLine(3, 12, 300, 12.57), segLine(0, 12, 600, 12.54), segLine(1, 12, 900, 12.51), segLine(4, 12, 1100, 12.48)],
      }),
    },
    // a train within a second of the leader, ZHO far behind: five lines end within one text row, so their end labels
    // are pushed apart in gap order; where the plot is too low for all of them (compact), KUH's label and the nearest
    // to it stay and the rest are dropped (their lines stay)
    closeTogether: {
      ...base,
      gapper: lines({ cars: liveField([0, 20, 40, 60, 80, 1500]) }),
    },
    // an SC that ended with the leader 30 % into lap 13 (the field bunched from lap 10): the band stops at 12.3 and the
    // dotted live segments run on past it to about 12.6, so the chart shows the SC is over
    scEnded: {
      ...base,
      gapper: lines({ cars: liveField([0, 300, 600, 900, 1100, 1500], { at: 10, ms: -4000 }), phases: [phase('SC', 9.4, 12.3)] }),
    },
    // an SC still out, deployed with the leader 70 % into lap 12: its band runs to the right edge
    safetyCarOut: { ...base, gapper: lines({ phases: [phase('SC', 11.7)] }) },
    // a VSC inside laps 3 and 4, and a red flag under which the field stood still (it starts and ends at 9.0)
    virtualSafetyCarAndRed: { ...base, gapper: lines({ phases: [phase('VSC', 3.2, 4.1), phase('red', 9, 9)] }) },
    // retired car (PIA): `gaps.gapper` keeps an out-of-race car's line (review 2, F2): its completed laps to lap 7 and
    // no live point, so the line stops there and is named at its end; lapped car: it has completed fewer laps than the
    // leader and its live point is in its own lap 11
    retiredAndLapped: {
      ...base,
      gapper: lines({
        cars: [line(2, 12, 0, undefined, liveLap(0)), line(3, 12, 300, undefined, liveLap(1)), line(0, 12, 900, undefined, liveLap(2)), line(4, 7, 1100), line(1, 10, 1500, undefined, 10.5)],
      }),
    },
    fixedReference: { ...base, gapper: lines({ referenceLapMs: known(100_000, 0) }) },
    // lap 1 with the default reference (the leader's mean so far over its part lap, so the leader sits on the virtual
    // car): nobody has completed a lap, so each car's line is just its live point so far
    lapOne: {
      ...base,
      gapper: lines({
        referenceLapMs: known(104_200, 0),
        cars: [2, 3, 5, 0, 4, 1].map((id, rank) => entry(id, [], known({ lap: 0.35 - 0.02 * rank, gapMs: -400 * rank }, 0))),
      }),
    },
    // a car average of a car the field lacks: the header shows the mark where the car's code goes
    referenceCarUnknown: { ...base, gapper: lines({ reference: { kind: 'carAverage', carId: known(carId(9), 0) }, referenceLapMs: known(104_800, 0) }) },
    referenceUnknown: { ...base, gapper: lines({ referenceLapMs: unknown('insufficientData'), cars: [] }) },
    // the rejoin ghost (1-ghost-views.html): KUH's line plus each condition's loss over the last 6 laps (7 to 12), faint
    // 1 px lines G dotted, VSC dashed, SC dash-dot, lettered at their ends; ZHO's ghost lines are in the topic but not
    // drawn (the panel's car is KUH); the header names the losses `pit G 20.3 VSC 13.1 SC 9.8`, each followed by its
    // lane value's mark (green learned, VSC declared, SC overridden; simulator switch Task U)
    ghostLines: { ...base, ghosts: ghostLinesOf([KUH, ZHO], [900, 1500], 7, 12), rejoin: rejoinOf(KUH) },
    noSession: { ...base, session: undefined },
    empty: { ...base, gapper: lines({ referenceLapMs: unknown('insufficientData'), cars: [] }), cars: [] },
  },
  // Task 38: one size at each mode's minimum plus the edges just inside it.
  fit: [
    { mode: 'compact', cols: 36, rows: 8 },
    { mode: 'compact', cols: 54, rows: 10 },
    { mode: 'compact', cols: 71, rows: 13 },
    { mode: 'full', cols: 72, rows: 14 },
    { mode: 'full', cols: 90, rows: 17 },
  ],
};

export default gallery;
