// A secant inside the read's range (race model CHAINCOV; math §8.1; C3, C62a). The chain's central secants step each
// read by its own spread; a read whose own spread exceeds its distance to its declared range's end (a spread entry
// such as `pit-stop.noiseMs`, range [0, …], learned at 54 ± 61 on real data) was stepped outside its range, the
// downstream fit gave NaN there, the NaN became a sensitivity, and `chainCovariance` threw "singular matrix" at the
// first term variance (`sessionValues`) that read it. Synthetic sessions only, no data dir, no storage (C84); the
// toys' values are planted in their samples, no research number is pinned.
import { describe, expect, it } from 'vitest';
import type { ProfileId } from '@pitwall/domain';
import { runChain } from '../../../src/profiles/learn/chain.ts';
import { AI, callsOf, chainInput, entry, field, num, toy, toySession, type ToyLog } from './support.ts';

/**
 * `toy.s` a spread (range [0, 400]) learned near 5 from few noisy laps, so its own spread exceeds its value;
 * `toy.d` (kind 1, its session values computed by the chain) reads it through a function defined on the range only.
 */
const setup = () => {
  const log: ToyLog = [];
  const estimators = [
    toy({ id: 'toy-s', key: 'toy.s', who: 'driver', log, sigma: 40 }),
    toy({
      id: 'toy-d',
      key: 'toy.d',
      who: 'driver',
      log,
      reads: ['toy-s'],
      // defined on the read's range only: a negative spread has no square root
      minus: (read, p) => Math.sqrt(num(read(p, 'toy.s'))),
    }),
  ];
  const entries = [
    entry('toy.s', 'driver', { estimator: 'toy-s', range: [0, 400] }),
    entry('toy.d', 'driver', { estimator: 'toy-d', kind: 1 }),
  ];
  const sessions = [1, 2].map((uid) => toySession({ uid, slots: field({ perCar: 2, base: 5, wobble: 1 }) }));
  return { log, estimators, entries, sessions };
};

describe('runChain: a secant stays inside the read\'s declared range (math §8.1; CHAINCOV)', () => {
  it('the run learns every value without throwing; every sensitivity and every session value is finite', () => {
    const { estimators, entries, sessions } = setup();
    const result = runChain(chainInput({ estimators, sessions, entries }));
    for (const [profile, byKey] of Object.entries(result.values)) {
      for (const [key, v] of Object.entries(byKey)) {
        for (const [r, x] of Object.entries(v.sensitivities)) expect(Number.isFinite(x), `${profile}|${key} → ${r}`).toBe(true);
        expect(Number.isFinite(v.total), `${profile}|${key} total`).toBe(true);
      }
    }
    for (const [session, byProfile] of Object.entries(result.bySession)) {
      for (const [profile, byKey] of Object.entries(byProfile)) {
        for (const [key, v] of Object.entries(byKey)) {
          expect(Number.isFinite(v.total), `${session} ${profile}|${key} total`).toBe(true);
          if (v.value.known) expect(Number.isFinite(v.value.value), `${session} ${profile}|${key}`).toBe(true);
        }
      }
    }
    const p = AI[0] as ProfileId;
    // the planted case (as driver:ai:9|pit-stop.noiseMs at 54 ± 61 on real data): toy.s's own spread exceeds its value
    const s = result.values[p]?.['toy.s'];
    expect(s?.value.known).toBe(true);
    expect((s?.own ?? 0) > num(s)).toBe(true);
    // toy.d did move with toy.s: the sensitivity is there, not dropped
    const d = result.values[p]?.['toy.d'];
    expect(Object.keys(d?.sensitivities ?? {})).toContain(`${p}|toy.s`);
  });

  it('no estimate is handed a read value outside the read\'s declared range', () => {
    const { log, estimators, entries, sessions } = setup();
    try {
      runChain(chainInput({ estimators, sessions, entries }));
    } catch {
      // today's throw comes after the out-of-range reads; the reads are what this test checks
    }
    const reads = callsOf(log, 'toy-d', 'estimate').flatMap((c) => c.read.filter((r) => r.key === 'toy.s'));
    expect(reads.length).toBeGreaterThan(0);
    for (const r of reads) {
      const x = num(r.value);
      expect(x >= 0 && x <= 400, `${r.profile}|toy.s read at ${x}`).toBe(true);
    }
  });
});
