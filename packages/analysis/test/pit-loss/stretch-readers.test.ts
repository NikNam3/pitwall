// The run snapshot's pit-exit stretch end (simulator switch Task J; R94; C62a): on a race with declared profiles the
// track's `pit-loss.stretchEnd` and the track population's are the declared default, known before the race's first stop.
// Built races on the committed track 26, whose track file holds no `defaults.pitStretchEndFraction`: its declared default
// is the research seed (R94). The whole stop's readers (crossover's payback, strategy-overview's loss) moved with the
// whole stop to `stop-cost` (Task F2): `test/stop-cost/whole-stop.test.ts`.
import type { ProfileId } from '@pitwall/domain';
import { describe, expect, it } from 'vitest';
import { STOP_TRACK, withStopModel } from '../rejoin/stop-model.ts';
import { RACE, situatedView } from '../situated.ts';
import { STRETCH_END_KEY } from './stretch-support.ts';

describe("the declared run snapshot's stretch end (R94)", () => {
  it('track 26 (its file holds none) and the track population: the research seed 0.10 ± 0.08, known', () => {
    const view = withStopModel(situatedView({ phase: RACE }));
    if (!view.profiles.known) throw new Error('no profiles');
    for (const profile of [STOP_TRACK, 'track:population'] as ProfileId[]) {
      const v = view.profiles.value.values[profile]?.[STRETCH_END_KEY];
      expect(v?.value, profile).toMatchObject({ known: true, value: 0.1 });
      expect(v?.total, profile).toBeCloseTo(0.08, 9);
    }
  });
});
