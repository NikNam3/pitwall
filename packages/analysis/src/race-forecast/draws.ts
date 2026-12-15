// The forecast's draws (spec 6.3, C2): every draw comes from a stream keyed by (scenario, car, lap, purpose), hashed
// from one base seed taken from the injected generator. One car's extra stop, or another car's missing noise, so
// changes no other draw. Plain data and module functions (no closures per forecast, so the hot loop stays optimised).

/**
 * What a draw is for; part of its stream's key: the imperfection's gamma (`scatter` its normals, `accept` its
 * uniforms), a big event, a retirement, a pass, the two-layer profile draw, a stop's stationary time.
 */
export const PURPOSE = { scatter: 3, accept: 4, bigEvent: 5, retire: 6, pass: 7, profiles: 8, stop: 9 } as const;

/**
 * The seeded sub-stream of race index `race` under base seed `base` for the two-layer profile draw (C7; math §12, C2):
 * the stream `PURPOSE.profiles` under the key (base, race); its k-th value is `uniformOf(stream, k)`. One race's draws
 * so depend on (base, race) alone, never on another race's.
 */
export function profileRng(base: number, race: number): { next(): number; int(min: number, max: number): number } {
  const stream = streamOf(mix(mix(0x811c9dc5, base), race), PURPOSE.profiles);
  let k = 0;
  const next = (): number => uniformOf(stream, k++);
  return { next, int: (min, max) => min + Math.floor(next() * (max - min + 1)) };
}

/** One step of a 32-bit hash over one key part (murmur3's finaliser). */
function mix(h: number, part: number): number {
  h = Math.imul(h ^ (part | 0), 0x9e3779b1);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/** The streams of one scenario under one base seed: its key's head, and per car slot the head's step for that car. */
export type Draws = { head: number; car: Int32Array };

/** The streams of scenario `scenario` under base seed `base`, their per-car steps written to `car` (one per car slot). */
export function drawsInto(base: number, scenario: number, car: Int32Array): Draws {
  const head = mix(mix(0x811c9dc5, base), scenario);
  for (let c = 0; c < car.length; c++) car[c] = mix(head, c);
  return { head, car };
}

/** The key of car `car`'s streams on lap `lap` (a lap of 0 for the per-scenario draws). */
export const streamKey = (d: Draws, car: number, lap: number): number => mix(d.car[car] ?? mix(d.head, car), lap);

/** The head of the stream `purpose` under `key`: every value of that stream hashes from it. */
export const streamOf = (key: number, purpose: number): number => mix(key, purpose);

/** 2⁻³²: a uint32 times it is exactly that uint32 divided by 2³² (a power of two), without the division. */
const TO_UNIT = 2 ** -32;

/** A uniform in [0, 1): the `k`-th value of the stream whose head is `stream` (`streamOf`). */
export const uniformOf = (stream: number, k: number): number => (mix(stream, k) >>> 0) * TO_UNIT;

/** A uniform in [0, 1): the `k`-th value of the stream `purpose` under `key`. */
export const uniform = (key: number, purpose: number, k: number): number => uniformOf(mix(key, purpose), k);

const TWO_PI = 2 * Math.PI;

/** A standard normal (Box-Muller) from the `k`-th pair of the stream whose head is `stream`. */
export const normalOf = (stream: number, k: number): number => Math.sqrt(-2 * Math.log(1 - uniformOf(stream, 2 * k))) * Math.cos(TWO_PI * uniformOf(stream, 2 * k + 1));

/** A standard normal (Box-Muller) from the `k`-th pair of the stream `purpose` under `key`. */
export const normal = (key: number, purpose: number, k: number): number => normalOf(mix(key, purpose), k);

/**
 * A standard gamma draw (scale 1) of shape `shape` from the stream heads `normals` and `uniforms` (Marsaglia and
 * Tsang's method; a shape below 1 boosted by a uniform's power): the imperfection's ε at scale 1 (R91; math §2.7, the
 * gamma family). 0 for a shape that is not positive; throws on a shape that is not finite (a bug upstream, C3: no try
 * would ever be accepted). Deterministic: the k-th try reads the k-th values of both streams.
 */
export function gammaOf(normals: number, uniforms: number, shape: number): number {
  if (!Number.isFinite(shape)) throw new Error(`gammaOf: shape ${shape} is not finite`);
  if (!(shape > 0)) return 0;
  const boosted = shape < 1;
  const a = boosted ? shape + 1 : shape;
  const d = a - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  // uniform 0 boosts a shape below 1; the tries read uniforms 1, 2, …
  for (let k = 0; ; k++) {
    const x = normalOf(normals, k);
    let v = 1 + c * x;
    if (v <= 0) continue;
    v = v * v * v;
    const u = uniformOf(uniforms, k + 1);
    // Marsaglia and Tsang's squeeze, `1 − u < 1 − 0.0331 x⁴`, implies the log test: the same tries accepted, fewer logs
    const x2 = x * x;
    if (1 - u < 1 - 0.0331 * x2 * x2 || Math.log(1 - u) < 0.5 * x2 + d - d * v + d * Math.log(v)) {
      const g = d * v;
      return boosted ? g * Math.pow(1 - uniformOf(uniforms, 0), 1 / shape) : g;
    }
  }
}

/**
 * The draws a lap's start reads, per car and lap, in this order in `ScenarioDraws.lap` (`LAP_DRAWS` a car's lap): the
 * big-event and retirement uniforms, and the imperfection's standard gamma (`gammaOf`) with the shape it was drawn at
 * (NaN: not drawn yet).
 */
export const LAP_DRAW = { bigEvent: 0, retire: 1, gamma: 2, gammaShape: 3 } as const;
export const LAP_DRAWS = 4;

/**
 * One scenario's draws under one base seed that every forecast of it reads alike: per car and lap (`car × laps + lap`)
 * the first uniform of the big-event and retirement streams and the imperfection's standard gamma (`LAP_DRAW`). The
 * uniforms depend only on (base, scenario, car, lap), the gamma on those and its shape (kept with it, drawn again at
 * another shape); never on the policies or the scenario's neutralisations or wetness, so a planner's run keeps one per
 * scenario for its candidates (common random numbers, C2) and the forecast fills it on first use (NaN: not drawn yet).
 * Pure: a value read equals the value drawn.
 */
export type ScenarioDraws = { base: number; scenario: number; cars: number; laps: number; lap: Float64Array };

/** An empty `ScenarioDraws` for scenario `scenario` under base seed `base`, `cars` car slots and `laps` lap numbers. */
export function scenarioDrawsTable(base: number, scenario: number, cars: number, laps: number): ScenarioDraws {
  return { base, scenario, cars, laps, lap: new Float64Array(cars * laps * LAP_DRAWS).fill(Number.NaN) };
}

/**
 * Fills a car's lap draws into `to` at `at` (`LAP_DRAW` order; `at` is `(car × laps + lap) × LAP_DRAWS`) from its stream
 * key `key` (`streamKey(draws, car, lap)`).
 */
export function drawLap(key: number, to: Float64Array, at: number): void {
  to[at + LAP_DRAW.bigEvent] = uniformOf(mix(key, PURPOSE.bigEvent), 0);
  to[at + LAP_DRAW.retire] = uniformOf(mix(key, PURPOSE.retire), 0);
  to[at + LAP_DRAW.gamma] = Number.NaN;
  to[at + LAP_DRAW.gammaShape] = Number.NaN;
}
