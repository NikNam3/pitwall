// Defaults of `forecast-field` (SP4.3a spec 6.1, 6.2, 8): the "as of" placement, the stand-ins of the starting point,
// the wet values (`wetParamsOf`), the calibration path's prior slick offsets (`priorOffsets`) and the grid start's
// rival odds and fresh sets.
import { defineConfig } from '@pitwall/engine/readers';

export const FORECAST_FIELD_CONFIG = defineConfig('forecast-field', {
  /** The "as of" build's lap fraction and gap may differ from the live build's by less than this (ms). Source: pitwall estimate (spec 6.1). */
  placementToleranceMs: 1500,
  /** The soft's fresh-set offset against medium without a track file's, in ms (the calibration path's prior, `priorOffsets`). Source: research 13 §1 (assumed). */
  defaultSoftOffsetMs: -600,
  /** The hard's fresh-set offset against medium without a track file's, in ms (the calibration path's prior, `priorOffsets`). Source: research 13 §1 (assumed). */
  defaultHardOffsetMs: 500,
  /** The inter's offset against medium on a dry track, in ms (the wetness term adds the rest). Source: spike 4.3b-defaults (research 19 §4): Singapore's slick/inter crossover at 6–8 s inter excess, with interMsPerWetnessMs 0.5; one crossover, thin; the three wet values hold together */
  interOffsetMs: 3500,
  /** The wet's offset against medium on a dry track, in ms. Source: spike 4.3b-defaults (research 19 §4): Miami's wet/inter meeting at 12.5 s inter excess, with interOffsetMs 3500 and interMsPerWetnessMs 0.5; one race, thin */
  wetOffsetMs: 8100,
  /** An inter's loss per ms of track wetness. Source: pitwall estimate; not identifiable from the recordings (research 19 §4) */
  interMsPerWetnessMs: 0.5,
  /** A wet's loss per ms of track wetness. Source: spike 4.3b-defaults (research 19 §4): Miami sWet/sInter 0.49 ± 0.12 (14 laps) × interMsPerWetnessMs 0.5; one race, thin */
  wetMsPerWetnessMs: 0.25,
  /** The sd of the wetness prior (a dry track) while track-wetness has no known state, in ms. Source: pitwall estimate (ruling R40). */
  priorWetnessSdMs: 1500,
  /** Whether a rival whose owesStop is unknown is assumed to owe a stop. Source: pitwall estimate (ruling R40: the dry race's compound rule). */
  assumeOwesStop: true as boolean,
  /**
   * The compound a car's newest lap stands in with when its visual compound is unknown (a noise compound: soft, medium,
   * hard, inter, wet; another value gives this default). Source: pitwall estimate (the reference compound, the lap
   * model's zero offset; final review F4).
   */
  unknownCompound: 'medium' as string,
  /** Whether a car whose driver is unknown (no car-driver span yet) is modelled as a human. Source: pitwall estimate (the AI, the field's majority; final review F4). */
  unknownDriverIsHuman: false as boolean,
  /**
   * A rival's start compound on the grid when it is unknown (`rivalStartOdds*`, the chances of soft, medium and hard;
   * restricted to the compounds it has a fresh set of where its sets are visible). Source: the AI's start compounds in
   * the stored dry races (Task 7, measured once): 5 races (Singapore, Zandvoort, Texas, Spa, Shanghai; a league restart
   * and a reused session uid counted once), 94 AI starts: 61 soft, 33 medium, 0 hard.
   */
  rivalStartOddsSoft: 0.65,
  /** See `rivalStartOddsSoft`. Source: as there (33 of 94). */
  rivalStartOddsMedium: 0.35,
  /** See `rivalStartOddsSoft`. Source: as there (0 of 94). */
  rivalStartOddsHard: 0,
  /**
   * A fresh race allocation's sets per compound (`freshRaceSets*`, SP4.3e Task 3, spec §4.4 item 3): the planning round's
   * race sets with the race assumptions' `sets: 'fresh'`, per our car, every set new. Source: measured 2026-11-18 from
   * the first TyreSets of both cars of the fresh-lobby race `2026-11-18_00-37-17_6ca2663a73e7b608_car18.pwrec.gz` and
   * `_car19`: available new dry sets S×3 (recommended for sessions 5, 5, 6), M×2 (15, 6), H×1 (15); inters ×4, wets ×3.
   */
  freshRaceSetsSoft: 3,
  /** See `freshRaceSetsSoft`. Source: as there (M×2). */
  freshRaceSetsMedium: 2,
  /** See `freshRaceSetsSoft`. Source: as there (H×1). */
  freshRaceSetsHard: 1,
  /** See `freshRaceSetsSoft`. Source: as there (inters ×4). */
  freshRaceSetsInter: 4,
  /** See `freshRaceSetsSoft`. Source: as there (wets ×3). */
  freshRaceSetsWet: 3,
});
