// A view whose stops come from the race model's values (simulator switch Task F; R92; C43, C84): the built race on the
// committed track 26 with every car's car-driver span, the empty run snapshot (`withDeclaredProfiles`: every key its
// declared default, the start association from the slots), every refined output over it (`withRefinedOutputs`, `plant`
// moving chosen values by profile and key), and `stop-cost`'s output computed by its own calculator on them. So a unit
// that prices a whole stop (`stopLapsMs`: the lane loss, the stationary time and the out-lap's remainder) finds every
// value the race model holds, and a test moves a stop's terms by planting them where every reader reads them.
import { ActualCompound, known, VisualCompound, type CarId, type CarState, type EntryKey, type ProfileId, type ProfileValue, type TyreSet } from '@pitwall/domain';
import type { DeepReadonly, EngineView } from '@pitwall/engine/readers';
import { withDeclaredProfiles } from '../../../../test-support/builders/declared-profiles.ts';
import { STOP_COST, stopCostCalculator } from '../../src/stop-cost/index.ts';
import { committedTrack, openDriverSpan, withRefinedOutputs } from '../shared/race-model/support.ts';

/** The committed track the stop views race on. */
export const STOP_TRACK_ID = 26;
/** Its profile in the start association. */
export const STOP_TRACK: ProfileId = `track:${STOP_TRACK_ID}`;

/** A plant: moves a refined value by profile and key (the identity leaves it). */
export type Plant = (profile: ProfileId, key: EntryKey, v: ProfileValue) => ProfileValue;

/** `v` with its value moved by `by`. */
export const moved = (v: ProfileValue, by: number): ProfileValue => (v.value.known ? { ...v, value: known(v.value.value + by, v.value.at) } : v);

/** Plants applied one after another. */
export const plants =
  (...list: Plant[]): Plant =>
  (profile, key, v) =>
    list.reduce((x, p) => p(profile, key, x), v);

/** The track's lane loss of `condition` moved by `by` ms. */
export const laneBy =
  (condition: 'green' | 'vsc' | 'sc', by: number): Plant =>
  (profile, key, v) =>
    profile === STOP_TRACK && key === `pit-loss.laneMs.${condition}` ? moved(v, by) : v;

/** Every stop level of the track moved by `by` ms: every mixture's mean stationary time moves by `by`. */
export const levelsBy =
  (by: number): Plant =>
  (profile, key, v) =>
    profile === STOP_TRACK && /^pit-stop\.levelMs\.\d$/.test(key) ? moved(v, by) : v;

/** Every tyre profile's lap-1 warm-up moved by `by` ms (the new set's warm-up sits on the out-lap whole, review A1). */
export const warmupBy =
  (by: number): Plant =>
  (profile, key, v) =>
    profile.startsWith('tyre:') && key.split('#')[0] === 'tyre-warmup.lap1' ? moved(v, by) : v;

/** The track's lane value of `condition` with the resolution `source` (its value unmoved). */
export const laneSource =
  (condition: 'green' | 'vsc' | 'sc', source: ProfileValue['source']): Plant =>
  (profile, key, v) =>
    profile === STOP_TRACK && key === `pit-loss.laneMs.${condition}` ? { ...v, source } : v;

/** The race's slicks (soft C3, the builders' fitted set; medium C2; hard C1), one fresh set each. */
const RACE_SLICKS: readonly (readonly [VisualCompound, ActualCompound])[] = [
  [VisualCompound.soft, ActualCompound.C3],
  [VisualCompound.medium, ActualCompound.C2],
  [VisualCompound.hard, ActualCompound.C1],
];

/**
 * A car's sets as the race holds them (Q3 a): a car holding none (the builders' empty list, or none received yet) gets
 * one fresh set of each slick, its fitted visual compound's fitted; so the start association names each slick's tyre
 * role (C62c) and the roles find the session's slicks. A car whose sets the view plants, or withholds (realism,
 * restricted), keeps them.
 */
const raceSetsOf = (tyres: DeepReadonly<CarState['tyres']>): DeepReadonly<CarState['tyres']['sets']> => {
  if (tyres.sets.known ? tyres.sets.value.sets.length > 0 : tyres.sets.reason !== 'notReceived') return tyres.sets;
  const sets: TyreSet[] = RACE_SLICKS.map(([visual, actual]) => ({
    actualCompound: actual,
    visualCompound: visual,
    wearPct: 0,
    available: true,
    fitted: visual === tyres.visualCompound,
    recommendedSession: 0,
    lifeSpanLaps: 35,
    usableLifeLaps: 30,
    lapDeltaMs: 0,
  }));
  return known({ sets, fittedIdx: Math.max(0, sets.findIndex((s) => s.fitted)) }, tyres.sets.known ? tyres.sets.at : 0);
};

/**
 * `view` as a race on track 26 (50 laps, medium race length) with an open car-driver span per car (the cars of `human`
 * human, the rest AI), the race's slick sets on every car holding none (`raceSetsOf`), the declared run snapshot, the
 * refined outputs over it with `plant`, and `stop-cost`'s output on them; every output already in `view` is kept.
 */
export function withStopModel(view: EngineView, o: { human?: readonly number[]; plant?: Plant } = {}): EngineView {
  const human = new Set(o.human ?? []);
  const drivers = view.live.cars.map((c) => openDriverSpan(c.id as CarId, human.has(c.id as number) ? 'human' : 'ai'));
  const raced: EngineView = {
    ...view,
    live: {
      ...view.live,
      cars: view.live.cars.map((c) => ({ ...c, tyres: { ...c.tyres, sets: raceSetsOf(c.tyres) } })),
      session: { ...view.live.session, trackId: STOP_TRACK_ID, totalLaps: 50, settings: { ...view.live.session.settings, raceLength: 'medium' } },
    },
    situation: { ...view.situation, byMachine: { ...view.situation.byMachine, 'car-driver': drivers } },
    track: committedTrack(STOP_TRACK_ID),
  };
  const refined = withRefinedOutputs(withDeclaredProfiles(raced), o.plant);
  const outputs = new Map<string, unknown>(refined.outputs);
  outputs.set(STOP_COST, stopCostCalculator.compute(refined));
  return { ...refined, outputs };
}
