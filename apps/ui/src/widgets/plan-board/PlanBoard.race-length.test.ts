// @vitest-environment jsdom
// Race model Plan 2, Task U1 (contract change 10, R73; C65, C68, C72–C74): the planning round's race-length setting.
// Approved row (user, 2026-11-24): docs/design/2026-11-16-sp4.3d/plan-board.html "Planning round: the race-length
// setting" and its README's "Plan 2 addition". Contract assumed of `PlanBoard.svelte` on top of PlanBoard.planning.test.ts:
//  - line 1 of the inputs (`inputs-set`, what the user sets) holds, after LAPS and before SETS, the label `LENGTH` and
//    its select `<select data-testid="length">`: one option per race-length setting in `RACE_LENGTHS` order, its value
//    the setting, its label `very short`, `short`, `medium`, `medium long`, `long`, `full`; the selected option the
//    round's `race.raceLength`; while that is `null`, a selected option `not set` with the value `''` (not choosable);
//  - while `race.raceLength` is `null` no planning job runs (R73; the bridge's, M5): the board draws no slot or DP line
//    (also with a preview present), in their place one line `[data-testid="no-plan"]` reading `no plan · LENGTH` in the
//    warning role (`data-role="warning"`, a theme role, C68); N shows the kit's absent mark `–`; `save` stays last;
//  - choosing a setting invokes the command `plans.race.set` once with `{ feedId, race: { laps, sets, conditions,
//    raceLength: <the choice> } }`, the round's other inputs as they are (laps `null` included: the decoder takes it);
//  - every other `plans.race.set` sender (LAPS, SETS, a conditions row, reset) carries the round's setting;
//  - a rejection (`{ ok: false, message }`) marks the select with the warning role and the bridge's message on hover
//    (C73), until the next choice succeeds.
// The six labels live in the widget's `text.ts` (no kit has them). Fails until the implementation.
import type { ActionOutcome, UiAction } from '@pitwall/contracts';
import { feedId, IMPORTED, RACE_LENGTHS } from '@pitwall/domain';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ActionsHarness from '../../../test/kit/ActionsHarness.svelte';
import type { ResolvedLink } from '../../kit/types.ts';
import { cases, caseOptions, forecastOf, KUH, LAPS, preview, round, SAMPLES } from './fixtures.ts';
import PlanBoard from './PlanBoard.svelte';
import { widget } from './widget.ts';

const mocks = vi.hoisted(() => ({ invoke: vi.fn<(id: string, args: unknown) => Promise<ActionOutcome>>() }));
vi.mock('../../kit/commands.ts', () => ({
  getWidgetCommands: () => ({ invoke: mocks.invoke }),
  setWidgetCommands: () => undefined,
}));

let respond: () => Promise<ActionOutcome> = () => Promise.resolve({ ok: true });
beforeEach(() => {
  respond = () => Promise.resolve({ ok: true });
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation((id: string) => {
    if (!(widget.commands as readonly string[]).includes(id)) throw new Error(`command "${id}" is not declared by the widget (C74)`);
    return respond();
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const SIZE = { mode: 'full', cols: 88, rows: 13, px: { width: 88 * 8, height: 13 * 19.6 }, dpr: 1 } as const;
const LINK: ResolvedLink = { group: 1, feedId: feedId('20778'), primary: KUH, compare: [], window: { kind: 'live' } };

type Data = Record<string, unknown>;

function mount(data: Data) {
  vi.stubEnv('DEV', true);
  vi.stubEnv('PROD', false);
  const sent: UiAction[] = [];
  const { container } = render(ActionsHarness, {
    send: (action: UiAction) => {
      sent.push(action);
      return Promise.resolve({ ok: true });
    },
    actions: widget.actions,
    component: PlanBoard as unknown as Component<Record<string, unknown>>,
    widgetProps: { data, options: { source: 'planning' }, size: SIZE, link: LINK },
  });
  return { container, sent };
}

const find = (c: Element, id: string): Element | null => c.querySelector(`[data-testid="${id}"]`);
function get(c: Element, id: string): HTMLElement {
  const el = find(c, id);
  if (el === null) throw new Error(`no ${id}`);
  return el as HTMLElement;
}
const all = (c: Element, prefix: string): Element[] => [...c.querySelectorAll(`[data-testid^="${prefix}"]`)];
const textOf = (el: Element | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const hovers = (el: Element): string[] => [el.closest('[title]'), ...el.querySelectorAll('[title]')].flatMap((e) => (e === null ? [] : [e.getAttribute('title') ?? '']));
const idsIn = (el: Element): string[] => [...el.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid') ?? '');
const lines = (c: Element): Element[] => [...c.querySelectorAll('div.line')];
const lengthOf = (c: Element): HTMLSelectElement => get(c, 'length') as HTMLSelectElement;
/** The line's text with every select replaced by its selected option's label (a select's textContent holds every option). */
function shownText(line: Element): string {
  const copy = line.cloneNode(true) as Element;
  for (const s of copy.querySelectorAll('select')) {
    const original = line.querySelector(`[data-testid="${s.getAttribute('data-testid') ?? ''}"]`) as HTMLSelectElement | null;
    s.replaceWith(original?.selectedOptions[0]?.textContent ?? '');
  }
  return textOf(copy);
}
async function choose(el: HTMLSelectElement, value: string): Promise<void> {
  el.value = value;
  await fireEvent.change(el);
}

const LABELS = { veryShort: 'very short', short: 'short', medium: 'medium', mediumLong: 'medium long', long: 'long', full: 'full' } as const;

describe('plan board: the race-length input shows the round\'s setting (contract change 10, R73)', () => {
  it('line 1: LENGTH and its select after LAPS, before SETS', () => {
    const { container: c } = mount(cases.planningRound);
    const set = get(c, 'inputs-set');
    expect(idsIn(set)).toEqual(['laps', 'length', 'sets']);
    expect(shownText(set)).toMatch(/^GRID\s+P8\s+LAPS\s+LENGTH\s+full\s+SETS\s+carried$/);
    expect(find(get(c, 'inputs-imported'), 'length')).toBeNull();
  });

  it('the select offers the six settings in RACE_LENGTHS order with their labels', () => {
    const { container: c } = mount(cases.planningRound);
    const options = [...lengthOf(c).options];
    expect(options.map((o) => o.value)).toEqual([...RACE_LENGTHS]);
    expect(options.map((o) => textOf(o))).toEqual(RACE_LENGTHS.map((rl) => LABELS[rl]));
  });

  it.each(RACE_LENGTHS)('the select shows the round\'s setting %s', (rl) => {
    const { container: c } = mount({ preview: preview(), prepared: round({ raceLength: rl }) });
    const select = lengthOf(c);
    expect(select.value).toBe(rl);
    expect(textOf(select.selectedOptions[0] ?? null)).toBe(LABELS[rl]);
  });

  it('empty (null): the select shows not set, which cannot be chosen; the six settings follow', () => {
    const { container: c } = mount(cases.planningNoLength);
    const select = lengthOf(c);
    expect(select.value).toBe('');
    const shown = select.selectedOptions[0];
    expect(textOf(shown ?? null)).toBe('not set');
    expect(shown?.disabled).toBe(true);
    expect([...select.options].filter((o) => o.value !== '').map((o) => o.value)).toEqual([...RACE_LENGTHS]);
    expect(shownText(get(c, 'inputs-set'))).toMatch(/\bLENGTH\s+not set\s+SETS\b/);
  });
});

describe('plan board: with the setting empty no planning job runs (R73)', () => {
  it('no plan · LENGTH in the warning role in place of the plan rows; N the absent mark; save last', () => {
    const { container: c } = mount(cases.planningNoLength);
    const noPlan = get(c, 'no-plan');
    expect(textOf(noPlan)).toBe('no plan · LENGTH');
    expect(noPlan.closest('[data-role]')?.getAttribute('data-role')).toBe('warning');
    expect(all(c, 'row-')).toHaveLength(0);
    expect(all(c, 'dp-')).toHaveLength(0);
    expect(textOf(get(c, 'inputs-imported'))).toMatch(/\bN\s+–\s+RAIN\b/);
    const ls = lines(c);
    expect(ls).toHaveLength(SIZE.rows);
    expect(ls[2]?.contains(noPlan) || ls[2] === noPlan).toBe(true);
    expect(find(ls.at(-1)!, 'save')).not.toBeNull();
  });

  it('a preview present (an earlier result) draws no plan while the setting is empty', () => {
    const { container: c } = mount({ preview: preview(), prepared: round({ raceLength: null }) });
    expect(find(c, 'no-plan')).not.toBeNull();
    expect(all(c, 'row-')).toHaveLength(0);
    expect(all(c, 'dp-')).toHaveLength(0);
    expect(find(c, 'entry-G2')).toBeNull();
    expect(textOf(get(c, 'inputs-imported'))).toMatch(/\bN\s+–\s+RAIN\b/);
    expect(textOf(get(c, 'inputs-imported'))).not.toContain('1200');
  });

  it('no laps and no setting: the same mark', () => {
    const { container: c } = mount(cases.planningNoLaps);
    expect(textOf(get(c, 'no-plan'))).toBe('no plan · LENGTH');
  });

  it('with a setting there is no such mark', () => {
    for (const data of [cases.planningRound, cases.planningComputing, cases.planningConditions]) {
      const { container: c } = mount(data);
      expect(find(c, 'no-plan')).toBeNull();
      cleanup();
    }
  });
});

describe('plan board: choosing a setting sends it in plans.race.set (C72–C74)', () => {
  it('choosing medium long invokes plans.race.set once with the round\'s other inputs', async () => {
    const { container: c, sent } = mount(cases.planningRound);
    await choose(lengthOf(c), 'mediumLong');
    expect(mocks.invoke.mock.calls).toEqual([['plans.race.set', { feedId: LINK.feedId, race: { laps: LAPS, sets: 'carried', conditions: IMPORTED, raceLength: 'mediumLong' } }]]);
    expect(sent).toEqual([]);
  });

  it('choosing from not set, with no laps yet, sends the laps as null', async () => {
    const { container: c } = mount(cases.planningNoLaps);
    await choose(lengthOf(c), 'short');
    expect(mocks.invoke.mock.calls).toEqual([['plans.race.set', { feedId: LINK.feedId, race: { laps: null, sets: 'carried', conditions: IMPORTED, raceLength: 'short' } }]]);
  });

  it('choosing keeps entered conditions', async () => {
    const conditions = { kind: 'entered', samples: SAMPLES.map(({ offsetMs, weather, rainPct }) => ({ offsetMs, weather, rainPct })) } as const;
    const { container: c } = mount({ prepared: round({ raceLength: null, conditions, forecast: forecastOf(SAMPLES, [0, 1]) }) });
    await choose(lengthOf(c), 'full');
    expect(mocks.invoke.mock.calls).toEqual([['plans.race.set', { feedId: LINK.feedId, race: { laps: LAPS, sets: 'carried', conditions, raceLength: 'full' } }]]);
  });
});

describe('plan board: every other plans.race.set sender keeps the setting', () => {
  const data = (): Data => ({ preview: preview(), prepared: round({ raceLength: 'mediumLong', forecast: forecastOf(SAMPLES) }) });
  const raceLengthOf = (call: unknown[] | undefined): unknown => ((call?.[1] as { race?: { raceLength?: unknown } } | undefined)?.race?.raceLength);

  it('LAPS', async () => {
    const { container: c } = mount(data());
    const laps = get(c, 'laps') as HTMLInputElement;
    laps.value = '50';
    await fireEvent.input(laps);
    await fireEvent.change(laps);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(raceLengthOf(mocks.invoke.mock.calls[0])).toBe('mediumLong');
  });

  it('SETS', async () => {
    const { container: c } = mount(data());
    await choose(get(c, 'sets') as HTMLSelectElement, 'fresh');
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(raceLengthOf(mocks.invoke.mock.calls[0])).toBe('mediumLong');
  });

  it('a conditions row and reset', async () => {
    const { container: c } = mount(data());
    await fireEvent.click(get(c, 'rain'));
    await choose(get(c, 'cond-1-weather') as HTMLSelectElement, 'overcast');
    await fireEvent.click(get(c, 'cond-reset'));
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    expect(mocks.invoke.mock.calls.map(raceLengthOf)).toEqual(['mediumLong', 'mediumLong']);
  });
});

describe('plan board: the bridge\'s rejection of a setting is shown (C73)', () => {
  it('the select in the warning role with the bridge\'s message on hover; the next accepted choice clears it', async () => {
    const message = 'raceLength must be one of the six settings';
    respond = () => Promise.resolve({ ok: false, reason: 'invalid', message });
    const { container: c } = mount(cases.planningRound);
    expect(lengthOf(c).getAttribute('data-role')).toBeNull();
    await choose(lengthOf(c), 'long');
    await vi.waitFor(() => expect(lengthOf(c).getAttribute('data-role')).toBe('warning'));
    expect(hovers(lengthOf(c))).toContain(message);
    respond = () => Promise.resolve({ ok: true });
    await choose(lengthOf(c), 'short');
    await vi.waitFor(() => expect(lengthOf(c).getAttribute('data-role')).toBeNull());
    expect(hovers(lengthOf(c))).not.toContain(message);
  });

  it('a rejection without a message shows rejected', async () => {
    respond = () => Promise.resolve({ ok: false, reason: 'invalid' });
    const { container: c } = mount(cases.planningRound);
    await choose(lengthOf(c), 'long');
    await vi.waitFor(() => expect(lengthOf(c).getAttribute('data-role')).toBe('warning'));
    expect(hovers(lengthOf(c))).toContain('rejected');
  });
});

describe('plan board: the gallery cases carry the setting', () => {
  it('planningRound holds full; planningNoLength holds null, drawn with source planning', () => {
    expect(cases.planningRound.prepared.open && cases.planningRound.prepared.race.raceLength).toBe('full');
    const noLength = cases.planningNoLength.prepared;
    expect(noLength.open && noLength.race.raceLength).toBeNull();
    expect(noLength.open && noLength.race.laps).toBe(LAPS);
    expect(caseOptions.planningNoLength).toEqual({ source: 'planning' });
  });

  it('the first gallery case (the baseline) is still the race', () => {
    expect(Object.keys(cases)[0]).toBe('race');
  });
});
