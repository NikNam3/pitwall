// The lane loss's own scatter and the track files' lane loss (run5 revision §2.4 "the lane loss's own scatter", review 3
// N3; §4 R86; §3 R85's file parent; D16; C62a, C62b, C86):
// - `pit-loss.laneMs.noise` (track each, ms [0, 3000], kind 1 field, parent the track population's, declared 500 ± 750
//   neutral, the spread the range / 4 as every neutral default's, teaches races), learned by `pit-loss.lane-noise`: the robust spread of a session's lane losses around their
//   condition's centre, each condition (green, VSC, SC) centred on its own and the scatter pooled (user, 2026-12-08), as
//   `pit-loss.inLapShare.noise`; it runs before the lane-loss estimators, which read it for the Huber cutoff
//   k · σ and the variance Σhσ²/(Σh)² in place of `pit-stop.noiseMs` (R71's cutoff superseded);
// - `pit-loss.laneMs.*`'s declared default points at the track file's `defaults.pitLaneLossMs.*`, ± 1 s green, ± 2 s VSC
//   and SC (user, 2026-12-08); a track's parent of each file-defaulted entry is its file value (`{ file: true }`).
//
// Planted races only (`support.ts`); the planted scatter and lane losses are this file's own, never a research value.
import { LEARN_HYPER_DEFAULTS, type EntryKey, type ProfileId, type ValueRef } from '@pitwall/domain';
import { chainOrder, type Estimator, type EstimatorCtx, type Observation, type ProfileValues, type ReadValue } from '@pitwall/engine/readers';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkEstimator, type EstimatorCheck, type Simulated } from '../../../engine/test/support/estimator-properties.ts';
import type { Rng } from '../../../engine/src/util/rng.ts';
import { pv } from '../../../engine/test/support/profile-values.ts';
import { PIT_LOSS_ESTIMATORS } from '../../src/pit-loss/estimators.ts';
import { PIT_STOP_ESTIMATORS } from '../../src/pit-stop/estimators.ts';
import { ALL_ENTRIES, entryOf, ZERO_POINTS } from '../../src/shared/entries/index.ts';
import { huberSpread } from '../../src/shared/estimation/index.ts';
import {
  CONDITIONS,
  estimatorOf,
  gauss,
  IN_LAP_SHARE,
  keysOf,
  LANE_LOSS,
  laneKey,
  merged,
  populationValues,
  raceSlice,
  routineStops,
  SHARE_KEY,
  type Condition,
  type PlantedStop,
  type SimCar,
} from './support.ts';

const CTX: EstimatorCtx = { config: {}, hyper: LEARN_HYPER_DEFAULTS };
const LANE_NOISE = 'pit-loss.lane-noise';
const LANE_NOISE_KEY = 'pit-loss.laneMs.noise';
const TRACKS: readonly ProfileId[] = ['track:3', 'track:4', 'track:5', 'track:6'];
const ref = (profile: ProfileId, key: EntryKey): ValueRef => `${profile}|${key}`;
const lookup =
  (values: ProfileValues): ReadValue =>
  (profile, key) =>
    values[profile]?.[key];
const normalObs = (out: ReturnType<Estimator<unknown>['observe']>, r: ValueRef): Extract<Observation, { kind: 'normal' }> => {
  const o = out.values[r];
  if (o === undefined || o.kind !== 'normal') throw new Error(`no normal observation of ${r}`);
  return o;
};

/** A stop's neutral time: none for green, 6 s of its in-lap and out-lap under VSC or SC otherwise (M3's `stopCondition`). */
const neutralOf = (c: Condition): PlantedStop['neutral'] => (c === 'green' ? undefined : { kind: c, inLapMs: 6000, outLapMs: 6000 });

/** Sixteen car slots, each its own team and AI driver: room for a session with stops of every condition. */
const MANY_CARS: readonly SimCar[] = Array.from({ length: 16 }, (_, i): SimCar => ({ ai: `driver:ai:${i + 1}`, car: `car:${i}` }));

/** The track population's values of the lane loss (green, 17 s ± 3 s) and the lane noise; track 3's lane noise `noise` ms. */
const laneValues = (noise: number): ProfileValues =>
  merged(
    { 'track:population': { ...populationValues(LANE_LOSS('green'), { value: 17_000, spread: 3000 }), ...populationValues(LANE_NOISE) } },
    { 'track:3': { [LANE_NOISE_KEY]: pv(noise, noise / 10), [laneKey('green')]: pv(17_000, 500) } },
  );

// ---------------------------------------------------------------------------------------------------------------------
// The entry and its estimator

describe('pit-loss.laneMs.noise (run5 revision §2.4)', () => {
  it('a track each entry in ms [0, 3000], kind 1, between, declared 500 ± 750 neutral, taught by races, learned by pit-loss.lane-noise', () => {
    const d = entryOf(LANE_NOISE_KEY);
    expect(d).toBeDefined();
    expect(d?.type).toBe('track');
    expect(d?.owner).toBe('pit-loss');
    expect(d?.estimator).toBe(LANE_NOISE);
    expect(d?.unit).toBe('ms');
    expect(d?.range).toEqual([0, 3000]);
    expect(d?.scope).toBe('each');
    expect(d?.kind).toBe(1);
    expect(d?.between).toBe(true);
    expect(d?.teaches).toEqual(['race']);
    expect(d !== undefined && 'value' in d.declared ? { value: d.declared.value, spread: d.declared.spread, kind: d.declared.from.kind } : undefined).toEqual({
      value: { known: true, value: 500, at: 0 },
      spread: 750,
      kind: 'neutral',
    });
    // a kind-1 field term: its own round and session τ (generated), its between spread on the track population
    for (const k of [`${LANE_NOISE_KEY}.tauRound`, `${LANE_NOISE_KEY}.tauSession`, `${LANE_NOISE_KEY}.tauBetween`]) expect(entryOf(k), k).toBeDefined();
  });

  it('pit-loss.lane-noise declares its entries and parents: a track the track population\'s same key, the population a root', () => {
    const e = estimatorOf(LANE_NOISE);
    expect(e.unit).toBe('pit-loss');
    expect([...e.entries].sort()).toEqual(keysOf(LANE_NOISE).sort());
    expect(e.entries).toContain(LANE_NOISE_KEY);
    expect(e.isolatedBy.length).toBeGreaterThan(0);
    expect(e.kind).toBe('quick');
    expect(e.levelReads ?? []).toEqual([]);
    for (const key of keysOf(LANE_NOISE)) {
      const expected = entryOf(key)?.scope === 'population' ? { trackPopulation: null } : { track: { profile: 'track:population', key }, trackPopulation: null };
      expect(e.parents[key], key).toEqual(expected);
    }
  });

  it('chain order: the lane noise before every lane loss; each lane loss reads it and no longer σ_stop', () => {
    const own = new Set(PIT_LOSS_ESTIMATORS.map((x) => x.id));
    const order = chainOrder([...PIT_STOP_ESTIMATORS, ...PIT_LOSS_ESTIMATORS]).map((x) => x.id).filter((id) => own.has(id));
    expect(order).toContain(LANE_NOISE);
    for (const c of CONDITIONS) {
      expect(order.indexOf(LANE_NOISE), c).toBeLessThan(order.indexOf(LANE_LOSS(c)));
      const e = estimatorOf(LANE_LOSS(c));
      expect(e.reads, c).toContain(LANE_NOISE);
      expect(e.reads, c).not.toContain('pit-stop.stop-noise');
    }
    // the lane noise reads no lane loss (it is measured around the session's own centre)
    for (const c of CONDITIONS) expect(estimatorOf(LANE_NOISE).reads).not.toContain(LANE_LOSS(c));
  });

  it('a session with one stop gives no observation of the lane noise', () => {
    const e = estimatorOf(LANE_NOISE);
    const one: PlantedStop = { car: 6, lap: 4, laneMs: 17_000 };
    expect(e.observe(e.measure(raceSlice({ uid: 'n1', track: 'track:3', stops: [one] }), CTX), lookup(laneValues(300)), CTX).values).toEqual({});
  });

  it("a session's observation is its stops' scatter around its own centre: the same scatter around a centre 3 s higher gives the same observation", () => {
    const e = estimatorOf(LANE_NOISE);
    const jitter = [0, 400, -400, 250, -250, 100];
    const stopsAt = (centre: number): PlantedStop[] => jitter.map((j, i) => ({ car: 4 + i, lap: 3 + i, laneMs: centre + j }));
    const obs = (centre: number) => normalObs(e.observe(e.measure(raceSlice({ uid: 'n2', track: 'track:3', stops: stopsAt(centre) }), CTX), lookup(laneValues(300)), CTX), ref('track:3', LANE_NOISE_KEY));
    const base = obs(17_000);
    // of the order of the planted scatter (sample sd 304 ms)
    expect(base.value).toBeGreaterThan(150);
    expect(base.value).toBeLessThan(600);
    expect(obs(20_000).value).toBeCloseTo(base.value, 3);
  });

  it('only routine stops enter (R41, R41a): a stop-go 15 s slower leaves the observation as it is', () => {
    const e = estimatorOf(LANE_NOISE);
    const read = lookup(laneValues(300));
    const stops: PlantedStop[] = [0, 400, -400, 250, -250].map((j, i) => ({ car: 5 + i, lap: 3 + i, laneMs: 17_000 + j }));
    const plain = e.observe(e.measure(raceSlice({ uid: 'n3', track: 'track:3', stops }), CTX), read, CTX);
    const withPenalty = e.observe(e.measure(raceSlice({ uid: 'n3', track: 'track:3', stops: [...stops, { car: 4, lap: 8, laneMs: 32_000, penaltyServed: true }] }), CTX), read, CTX);
    expect(withPenalty).toEqual(plain);
  });

  /**
   * `checkEstimator`'s options: four tracks, each its own per-stop lane scatter σ_t (log-normal between tracks, about
   * 400 ms), three races each, and a stop-go 15 s slower that must not enter. Green only (`mixed` false): six routine
   * green stops at θ_s + σ_t · z. Mixed (`mixed` true; per condition, pooled, user 2026-12-08): four green stops at
   * θ_s + σ_t · z, three VSC stops at θ_s + Δ_vsc + σ_t · z and three SC stops at θ_s + Δ_sc + σ_t · z, the condition
   * centres seconds apart (Δ_vsc about 4 s, Δ_sc about 7 s, each drawn per race): one planted σ_t for all ten.
   */
  const noiseCheck = (mixed = false): EstimatorCheck<unknown> => {
    const e = estimatorOf(LANE_NOISE);
    const simulate = (rng: Rng): Simulated => {
      const truth: Record<ProfileId, Record<EntryKey, number>> = {};
      const sessions: ReturnType<typeof raceSlice>[] = [];
      const sessionTruth: Record<ValueRef, number>[] = [];
      for (const track of TRACKS) {
        const sigma = 400 * Math.exp(0.3 * gauss(rng));
        truth[track] = { [LANE_NOISE_KEY]: sigma };
        for (let k = 0; k < 3; k++) {
          const theta = 17_000 + 300 * gauss(rng);
          let planted: PlantedStop[];
          let stopGo: PlantedStop;
          if (!mixed) {
            planted = Array.from({ length: 6 }, (_, i): PlantedStop => ({ car: 4 + i, lap: 3 + i, laneMs: theta + sigma * gauss(rng) }));
            stopGo = { car: 3, lap: 2, laneMs: theta + 15_000, penaltyServed: true };
          } else {
            const centre: Record<Condition, number> = { green: theta, vsc: theta + 4000 + 300 * gauss(rng), sc: theta + 7000 + 300 * gauss(rng) };
            const plan: Condition[] = ['green', 'green', 'green', 'green', 'vsc', 'vsc', 'vsc', 'sc', 'sc', 'sc'];
            planted = plan.map((c, i): PlantedStop => ({ car: 1 + i, lap: 2 + i, laneMs: centre[c] + sigma * gauss(rng), neutral: neutralOf(c) }));
            stopGo = { car: 11, lap: 12, laneMs: theta + 15_000, penaltyServed: true };
          }
          sessions.push(raceSlice({ uid: `${track}-${k}`, weekend: `${track}-w${k}`, track, stops: [...planted, stopGo], ...(mixed && { cars: MANY_CARS, laps: 16 }) }));
          sessionTruth.push({ [ref(track, LANE_NOISE_KEY)]: sigma });
        }
      }
      return { truth, sessions, sessionTruth };
    };
    const gen = fc
      .record({
        track: fc.constantFrom(...TRACKS),
        uid: fc.integer({ min: 0, max: 1_000_000 }),
        stops: fc.array(fc.record({ lane: fc.integer({ min: 12_000, max: 26_000 }), penalty: fc.boolean(), condition: fc.constantFrom<Condition>(...(mixed ? CONDITIONS : (['green'] as const))) }), { maxLength: 6 }),
      })
      .map((o) =>
        e.measure(
          raceSlice({ uid: `g${o.uid}`, weekend: `gw${o.uid % 7}`, track: o.track, stops: o.stops.map((s, i): PlantedStop => ({ car: 4 + i, lap: 3 + i, laneMs: s.lane, penaltyServed: s.penalty, neutral: neutralOf(s.condition) })) }),
          CTX,
        ),
      );
    const noData = (profile: ProfileId): unknown =>
      profile === 'track:population' ? e.empty : e.measure(raceSlice({ uid: `nodata-${profile}`, track: profile, stops: [{ car: 4, lap: 5, laneMs: 20_000, penaltyServed: true }] }), CTX);
    return { gen, simulate, noData, values: { 'track:population': populationValues(LANE_NOISE) }, entries: ALL_ENTRIES, zeroPoints: ZERO_POINTS, draws: 100, runs: 50 };
  };

  it('checkEstimator: the planted per-stop scatter recovered; no data → its parent ± spread and the population\'s τs; combine associative, subtract undoes combine, observe sensitivities and recovery (C86; R61)', () => {
    checkEstimator(estimatorOf(LANE_NOISE), noiseCheck());
  }, 600_000);

  it('checkEstimator over green, VSC and SC stops whose centres lie seconds apart: the one planted scatter recovered, not inflated by the centres (per condition, pooled; user 2026-12-08)', () => {
    checkEstimator(estimatorOf(LANE_NOISE), noiseCheck(true));
  }, 600_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Per condition, pooled (user, 2026-12-08; run5 revision §2.4, math §2.4)

describe("the lane noise's statistic: each condition centred on its own centre, the scatter pooled (user, 2026-12-08)", () => {
  const e = () => estimatorOf(LANE_NOISE);
  const r = ref('track:3', LANE_NOISE_KEY);
  /** One planted scatter pattern (sample sd 237 ms), the same for every condition. */
  const JITTER = [0, 300, -300, 150, -150];
  /** Five stops of condition `c` around `centre` (`JITTER`), from car slot `first` on, one lap apart from lap `first + 1`. */
  const stopsOf = (c: Condition, centre: number, first: number): PlantedStop[] => JITTER.map((j, i) => ({ car: first + i, lap: first + i + 1, laneMs: centre + j, neutral: neutralOf(c) }));
  const obsOf = (stops: readonly PlantedStop[]) => normalObs(e().observe(e().measure(raceSlice({ uid: 'p1', track: 'track:3', cars: MANY_CARS, laps: 18, stops }), CTX), lookup(laneValues(300)), CTX), r);
  const GREEN = stopsOf('green', 17_000, 1);
  const VSC = stopsOf('vsc', 21_000, 6);
  const SC = stopsOf('sc', 25_000, 11);

  it("a session with only green stops: the robust spread of its lane losses around their centre, as the share noise's (Huber's proposal 2), as before the pooling", () => {
    expect(obsOf(GREEN).value / huberSpread(GREEN.map((s) => s.laneMs))).toBeCloseTo(1, 3);
  });

  it('green, VSC and SC stops 4 s apart with the same scatter: the observation is that scatter, not inflated by the centre differences', () => {
    const green = obsOf(GREEN);
    const pooled = obsOf([...GREEN, ...VSC, ...SC]);
    // within the pooled count's own small-sample difference; one shared centre would give about 3.3 s
    expect(Math.abs(pooled.value / green.value - 1)).toBeLessThan(0.15);
    // VSC and SC alone, each around its own centre
    expect(Math.abs(obsOf([...VSC, ...SC]).value / green.value - 1)).toBeLessThan(0.15);
  });

  it("each condition's centre is its own: moving the SC stops' centre by 6 s leaves the observation as it is", () => {
    const at = obsOf([...GREEN, ...VSC, ...SC]);
    const moved = obsOf([...GREEN, ...VSC, ...stopsOf('sc', 19_000, 11)]);
    expect(moved.value).toBeCloseTo(at.value, 3);
    expect(moved.variance).toBeCloseTo(at.variance, 3);
  });

  it('VSC and SC stops add to the pooled count: the same scatter from fifteen stops gives a narrower observation than from five', () => {
    const green = obsOf(GREEN);
    const withVsc = obsOf([...GREEN, ...VSC]);
    const pooled = obsOf([...GREEN, ...VSC, ...SC]);
    expect(withVsc.variance).toBeLessThan(green.variance);
    expect(pooled.variance).toBeLessThan(withVsc.variance);
    expect(pooled.variance).toBeLessThan(0.5 * green.variance);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The lane loss reads the track's lane noise

describe("the lane loss's cutoff and variance from the track's learned lane noise (run5 revision §2.4; R71's cutoff superseded)", () => {
  const green = () => estimatorOf(LANE_LOSS('green'));
  const r = ref('track:3', laneKey('green'));

  it('five stops at one lane loss: the variance is σ² / 5 from the track\'s lane noise, following it; no σ_stop read', () => {
    const e = green();
    const stat = e.measure(raceSlice({ uid: 'l1', track: 'track:3', stops: routineStops(17_000) }), CTX);
    // the values hold no driver's pit-stop.noiseMs: the lane loss never reads one
    const at = (noise: number) => normalObs(e.observe(stat, lookup(laneValues(noise)), CTX), r);
    expect(at(400).variance).toBeCloseTo((400 * 400) / 5, 3);
    expect(at(800).variance).toBeCloseTo((800 * 800) / 5, 3);
    expect(at(400).value).toBeCloseTo(17_000, 6);
  });

  it('a 4 s outlier counts fully under a wide lane noise, little under a narrow one; its sensitivity is to the track\'s lane noise only', () => {
    const e = green();
    const stat = e.measure(raceSlice({ uid: 'l2', track: 'track:3', stops: [...routineStops(17_000), { car: 10, lap: 8, laneMs: 21_000 }] }), CTX);
    const narrow = normalObs(e.observe(stat, lookup(laneValues(300)), CTX), r);
    const wide = normalObs(e.observe(stat, lookup(laneValues(8000)), CTX), r);
    // six stops: the plain mean is 17 667 ms
    expect(wide.value).toBeGreaterThan(17_500);
    expect(narrow.value).toBeLessThan(17_400);
    expect(narrow.sensitivities[ref('track:3', LANE_NOISE_KEY)] ?? 0).not.toBe(0);
    for (const k of Object.keys(narrow.sensitivities)) expect(k.endsWith('|pit-stop.noiseMs'), k).toBe(false);
  });

  it('every lane-loss estimator bumps its version: its observation\'s input changed (D16)', () => {
    for (const c of CONDITIONS) expect(estimatorOf(LANE_LOSS(c)).version, c).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// R86 and R85's file parent

describe("R86: the lane loss's declared default is the track file's lane loss, its spread honest (run5 revision §4)", () => {
  it.each([
    ['green', 1000],
    ['vsc', 2000],
    ['sc', 2000],
  ] as const)('pit-loss.laneMs.%s: field defaults.pitLaneLossMs.<condition>, spread %i ms', (c, spread) => {
    const d = entryOf(laneKey(c));
    expect(d !== undefined && 'file' in d.declared ? { file: d.declared.file, field: d.declared.field, spread: d.declared.spread } : undefined).toEqual({
      file: 'track',
      field: `defaults.pitLaneLossMs.${c}`,
      spread,
    });
    // the note says what the file value is (FILE_NOTE): the lane loss, no longer the real-F1 total stop loss
    const note = d !== undefined && 'file' in d.declared ? d.declared.from.note : '';
    expect(note).toContain('pitLaneLossMs');
    expect(note).not.toContain('`defaults.pitLossMs');
  });

  it("a filed track's parent of each file-defaulted entry is its file value (`{ file: true }`); the track population stays a root; the τs keep theirs", () => {
    for (const [id, key] of [...CONDITIONS.map((c) => [LANE_LOSS(c), laneKey(c)] as const), [IN_LAP_SHARE, SHARE_KEY] as const]) {
      const e = estimatorOf(id);
      expect(e.parents[key], key).toEqual({ track: { file: true }, trackPopulation: null });
      for (const tau of [`${key}.tauRound`, `${key}.tauSession`]) expect(e.parents[tau], tau).toEqual({ track: { profile: 'track:population', key: tau }, trackPopulation: null });
      // the layer's population entries are the estimator's own, roots
      for (const layer of [`${key}.fileCorrection`, `${key}.fileTauBetween`]) {
        expect(e.entries, layer).toContain(layer);
        expect(e.parents[layer], layer).toEqual({ trackPopulation: null });
      }
    }
  });
});
