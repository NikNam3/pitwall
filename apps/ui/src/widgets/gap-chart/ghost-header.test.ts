// @vitest-environment jsdom
// The gap chart's ghost-loss header (SP4.2 spec 4; simulator switch Task U, review A15; C65, C68). Each loss's source is
// the `profile` variant naming the lane value's resolution. Contract assumed:
//  - `text.sourceMarkOf(source)`: the badge's mark after a ghost loss; per resolution its own mark (a learned, a
//    declared and an overridden lane loss apart), a declared one marked (it rests on no learned value); any other
//    source the kit's mark (`sourceMark[kind]`); the marks themselves are wording (C68), judged on the screenshot;
//  - `GapChart.svelte` draws, after each loss in the header (`.ref`), that mark with the kit's source hover
//    (`sourceTitle(source)`).
import { cleanup, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { CarOverview, SessionInfo } from '@pitwall/contracts';
import { carId, feedId, known, unknown, type EstimateSource, type GapperLines } from '@pitwall/domain';
import InPanel from '../../../test/kit/InPanel.svelte';
import { sourceMark } from '../../kit/text.ts';
import { sourceTitle } from '../../kit/values/source-badge.ts';
import { GHOST_CONDITIONS, KUH, LOSS_SOURCE, profileSource, rejoinOf } from './fixtures.ts';
import GapChart from './GapChart.svelte';
import { sourceMarkOf } from './text.ts';

afterEach(cleanup);

const calibration: EstimateSource = { kind: 'calibration', setName: 'league', sources: 3, sessionShare: 0, parts: 'calibration' };
const RESOLUTIONS = [profileSource('learned'), profileSource('declared'), profileSource('override')];

describe('sourceMarkOf', () => {
  it('marks a learned, a declared and an overridden lane loss apart', () => {
    expect(new Set(RESOLUTIONS.map(sourceMarkOf)).size).toBe(3);
  });

  it('marks a declared lane loss: it rests on no learned value', () => {
    expect(sourceMarkOf(profileSource('declared'))).not.toBe('');
  });

  it("keeps the kit's mark for any other source", () => {
    expect(sourceMarkOf(calibration)).toBe(sourceMark.calibration);
  });
});

describe('the header with the ghost losses (full 72×14)', () => {
  /** No line drawn (no field): the header alone, with `rejoin.car`'s losses. */
  const gapper: GapperLines = {
    reference: { kind: 'leaderAverage', carId: unknown('notApplicable') },
    origin: known({ kind: 'lightsOut' }, 0),
    referenceLapMs: known(105_120, 0),
    cars: [],
    phases: [],
  };
  const session = { feedId: feedId('gallery'), sessionUid: '1', playerCar: carId(0), realism: false } as unknown as SessionInfo;

  function header(): HTMLElement {
    const size = { mode: 'full', cols: 72, rows: 14 };
    const { container } = render(InPanel, {
      component: GapChart as unknown as Component<Record<string, unknown>>,
      widgetProps: {
        data: { gapper, cars: [] as CarOverview[], session, rejoin: rejoinOf(KUH) },
        options: {},
        size: { ...size, px: { width: size.cols * 8, height: size.rows * 16 }, dpr: 1 },
        link: {},
      },
    });
    const ref = container.querySelector<HTMLElement>('.ref');
    if (ref === null) throw new Error('no header');
    return ref;
  }
  const textOf = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();

  it("follows each loss with its source's mark", () => {
    const h = textOf(header());
    expect(h).toContain(`pit G 20.3${sourceMarkOf(LOSS_SOURCE.green)} VSC 13.1${sourceMarkOf(LOSS_SOURCE.vsc)} SC 9.8${sourceMarkOf(LOSS_SOURCE.sc)}`);
  });

  it("gives each mark the kit's source hover", () => {
    const h = header();
    const titles = [...h.querySelectorAll<HTMLElement>('[title]')].map((e) => e.getAttribute('title'));
    for (const c of GHOST_CONDITIONS) expect(titles, c).toContain(sourceTitle(LOSS_SOURCE[c]));
  });
});
