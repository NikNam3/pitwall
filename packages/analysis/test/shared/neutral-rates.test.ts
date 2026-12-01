// A count rate's neutral start (task NEUTRALRATE; user decision 2026-12-01 Q1 a; R43, C62a, C86): an entry pooled as
// counts over exposure is pooled on the log-rate (`settingPoolRate`), so its from-neutral start must be a positive rate:
// the middle of its range, spread range / 4, as the absolute quantities'. Generic over the registry: every rate entry
// (`isRateEntry`, the generator's log-rate rule), its per-setting copies included. Slopes stay 0 (not log-pooled).
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES, isGeneratedSpread, neutralOf } from '../../src/shared/entries/index.ts';
import { isRateEntry } from '../../src/shared/entries/tau.ts';

const RATES = ALL_ENTRIES.filter((e) => isRateEntry(e) && !isGeneratedSpread(e.key));

describe('neutral starts of count rates (NEUTRALRATE)', () => {
  it('the registry declares count rates', () => {
    expect(RATES.length).toBeGreaterThan(0);
  });

  it('every count rate starts from-neutral at the middle of its range, positive', () => {
    for (const e of RATES) {
      const n = neutralOf(e.key);
      expect(n, e.key).toBeDefined();
      if (n === undefined || 'gameStated' in n) throw new Error(`${e.key}: a count rate is no game input`);
      const [lo, hi] = e.range;
      expect(n.value, `${e.key}: a positive neutral rate`).toBeGreaterThan(0);
      expect(n.value, `${e.key}: the middle of its range`).toBeCloseTo((lo + hi) / 2, 12);
    }
  });

  it("every pooled count rate's neutral spread is its range / 4", () => {
    for (const e of RATES) {
      if (e.key.includes('#')) continue; // a per-setting copy: the pooled spread widened by raceLengthBetween (R76)
      const n = neutralOf(e.key);
      if (n === undefined || 'gameStated' in n) throw new Error(`${e.key}: no neutral start`);
      const [lo, hi] = e.range;
      expect(n.spread, e.key).toBeCloseTo((hi - lo) / 4, 12);
    }
  });
});
