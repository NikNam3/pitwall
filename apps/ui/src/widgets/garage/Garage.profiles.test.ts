// @vitest-environment jsdom
// The garage's profiles tab (race-model Plan 2 Task M9; mockup docs/design/race-model/profile-browser.html, round 1
// Q1–Q2 = A; C65, C68, C73, C74). Contract assumed of `Garage.svelte` (props `WidgetProps<typeof widget>`):
//  - tab line: `tab-track`, `tab-car`, `tab-tyre`, `tab-driver` (the profile types), `tab-learn`, `tab-session` (only while
//    `association` names an association), `tab-stored`; the shown one has `aria-selected="true"`. A click switches the tab
//    in the window (C73) and sends nothing;
//  - the tree: per profile of the shown type a row `tree-<profileId>` with its `profiles.list` name; drivers in the
//    mockup's order: driver defaults, the persons (`driver:person:*`), the AI population, the AI drivers; tracks, cars and
//    tyres: the type's population first. A profile with stale values shows the count in `critical`. The tree's first
//    profile is shown at first; a click shows another (window-local, C73);
//  - the shown profile: a head `profile-head` with its name and id; per key of its `profiles.values` entry, in key order,
//    a row `entry-<key>` holding the value `value-<key>` (`presentation.source`'s role; an override followed by `ᵒ`; an
//    unknown value the kit's unknown mark with its reason on hover), the total spread as stored `total-<key>`, the source
//    `source-<key>` (learned: `learned <sessions> · <day>`; declared: its `from`; override: `override`, its note on hover)
//    and, for a stale value, the word `stale` in `critical`;
//  - a click on an entry row opens its provenance `prov-<key>` (window-local): `own` and the own spread as stored, `df`
//    and its value, each sensitivity's value ref key (`<profile>|<key>`'s key) with its factor, `sessions` and their count,
//    the estimator version `v<n>`, the game version, `against`; and the override fields `override-value-<key>`,
//    `override-total-<key>`, `override-note-<key>` with `override-set-<key>`; `set` sends one `profiles.override.set`
//    (`value` and `total` as typed, an empty field left out; for a `factor` entry the typed number is the value); an
//    overridden entry also has `override-clear-<key>`, which sends `profiles.override.clear`;
//  - `person-new` (`+ person`, driver tree) opens a name field `person-name` whose commit (its `change` event) sends one
//    `profiles.person.create { name }`;
//  - a rejected action (the panel's `send` resolves `{ ok: false, message }`) shows the bridge's message in
//    `rejection`, in `warning`, until the next action (C73).
// Fails until `Garage.svelte` exists (implementation) and the topic `profiles.sessions` exists (supervisor).
import type { ActionOutcome, UiAction } from '@pitwall/contracts';
import { carId, feedId } from '@pitwall/domain';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActionsHarness from '../../../test/kit/ActionsHarness.svelte';
import { unknownMark } from '../../kit/text.ts';
import type { ResolvedLink } from '../../kit/types.ts';
import { role } from '../../theme/index.ts';
import { AI, ai, cases, ID, KEY, VER } from './fixtures.ts';
import Garage from './Garage.svelte';
import { widget } from './widget.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const FULL = { mode: 'full', cols: 134, rows: 31, px: { width: 134 * 8, height: 31 * 19.6 }, dpr: 1 } as const;
const LINK: ResolvedLink = { group: 1, feedId: feedId('20777'), primary: carId(2), compare: [], window: { kind: 'live' } };

function mount(data: Record<string, unknown>, options: Record<string, unknown>, respond: () => Promise<ActionOutcome> = () => Promise.resolve({ ok: true })) {
  vi.stubEnv('DEV', true);
  vi.stubEnv('PROD', false);
  const sent: UiAction[] = [];
  const { container } = render(ActionsHarness, {
    send: (action: UiAction) => {
      sent.push(action);
      return respond();
    },
    actions: widget.actions,
    component: Garage as unknown as Component<Record<string, unknown>>,
    widgetProps: { data, options, size: FULL, link: LINK },
  });
  return { container, sent };
}

const find = (c: HTMLElement, id: string): HTMLElement | null => c.querySelector<HTMLElement>(`[data-testid="${id}"]`);
function get<T extends HTMLElement = HTMLElement>(c: HTMLElement, id: string): T {
  const el = find(c, id);
  if (el === null) throw new Error(`no ${id}`);
  return el as T;
}
const textOf = (el: Element | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The colour an element shows: its own inline colour or the nearest ancestor's, up to the widget. */
function colourOf(el: HTMLElement | null | undefined, stop: HTMLElement): string {
  for (let e: HTMLElement | null = el ?? null; e !== null && e !== stop.parentElement; e = e.parentElement) {
    if (e.style.color !== '') return e.style.color;
  }
  return '';
}
/** The innermost element of `scope` whose own text, trimmed, is `t`. */
const cellWithText = (scope: HTMLElement, t: string): HTMLElement | undefined =>
  [...scope.querySelectorAll<HTMLElement>('*')].reverse().find((e) => (e.textContent ?? '').trim() === t);
const hoverOf = (el: HTMLElement): string => el.closest('[title]')?.getAttribute('title') ?? el.querySelector('[title]')?.getAttribute('title') ?? '';
const treeIds = (c: HTMLElement): string[] => [...c.querySelectorAll('[data-testid^="tree-"]')].map((e) => e.getAttribute('data-testid')?.slice('tree-'.length) ?? '');
const entryKeys = (c: HTMLElement): string[] => [...c.querySelectorAll('[data-testid^="entry-"]')].map((e) => e.getAttribute('data-testid')?.slice('entry-'.length) ?? '');
async function commit(c: HTMLElement, id: string, value: string): Promise<void> {
  const field = get<HTMLInputElement>(c, id);
  await fireEvent.input(field, { target: { value } });
  await fireEvent.change(field, { target: { value } });
}
const flush = () => new Promise((r) => setTimeout(r, 0));

const DRIVERS = { tab: 'profiles', type: 'driver' };

describe('garage: the tab line', () => {
  it('the profile types, learn and stored; the shown one selected; a click switches it and sends nothing', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    expect(get(c, 'tab-driver').getAttribute('aria-selected')).toBe('true');
    for (const t of ['track', 'car', 'tyre', 'learn', 'stored']) expect(get(c, `tab-${t}`).getAttribute('aria-selected'), t).not.toBe('true');
    expect(find(c, 'tab-session')).toBeNull();
    await fireEvent.click(get(c, 'tab-track'));
    expect(get(c, 'tab-track').getAttribute('aria-selected')).toBe('true');
    expect(treeIds(c)[0]).toBe(ID.trackPopulation);
    await fireEvent.click(get(c, 'tab-learn'));
    expect(find(c, 'learn-run')).not.toBeNull();
    expect(sent).toEqual([]);
  });
});

describe('garage: the profile tree', () => {
  it('drivers: driver defaults, the persons, the AI population, the AI drivers; the stale counts in red', () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    expect(treeIds(c)).toEqual([ID.defaults, ID.asym, ID.dr, ID.kuh, ID.aiPopulation, ...AI.map((n) => ai(n))]);
    expect(textOf(get(c, `tree-${ID.dr}`))).toContain('DR');
    const two = cellWithText(get(c, `tree-${ID.dr}`), '2');
    expect(colourOf(two, c)).toBe(role('critical'));
    expect(cellWithText(get(c, `tree-${ID.kuh}`), '0')).toBeUndefined();
    expect(colourOf(cellWithText(get(c, `tree-${VER}`), '1'), c)).toBe(role('critical'));
  });

  it('tracks: the track population first, then the tracks', () => {
    const { container: c } = mount(cases.tracks, { tab: 'profiles', type: 'track' });
    expect(treeIds(c)).toEqual([ID.trackPopulation, ID.suzuka, ID.texas]);
  });

  it('shows the tree\'s first profile; a click shows another (window-local, sends nothing)', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    expect(textOf(get(c, 'profile-head'))).toContain('driver defaults');
    expect(textOf(get(c, 'profile-head'))).toContain(ID.defaults);
    await fireEvent.click(get(c, `tree-${VER}`));
    expect(textOf(get(c, 'profile-head'))).toContain('Verstappen');
    expect(textOf(get(c, 'profile-head'))).toContain(VER);
    expect(sent).toEqual([]);
  });
});

describe('garage: a profile\'s entries', () => {
  it('one row per resolved value, in key order', async () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    expect(entryKeys(c)).toEqual([KEY.offset, KEY.raceMode, KEY.burn, KEY.imperfectionShape, KEY.ratingsPace, KEY.wear].sort());
  });

  it('declared amber, learned plain, the ratings file plain with its source; an override plain with ᵒ and its note on hover', async () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    expect(colourOf(get(c, `value-${KEY.burn}`), c)).toBe(role('warning'));
    expect(textOf(get(c, `source-${KEY.burn}`))).toBe('neutral');
    expect(colourOf(get(c, `value-${KEY.offset}`), c)).toBe(role('text'));
    expect(textOf(get(c, `source-${KEY.offset}`))).toContain('learned 9');
    expect(colourOf(get(c, `value-${KEY.ratingsPace}`), c)).toBe(role('text'));
    expect(textOf(get(c, `value-${KEY.ratingsPace}`))).toContain('97');
    expect(textOf(get(c, `source-${KEY.ratingsPace}`))).toBe('ratings file');
    for (const k of [KEY.offset, KEY.burn, KEY.ratingsPace]) expect(textOf(get(c, `value-${k}`)), k).not.toContain('ᵒ');

    await fireEvent.click(get(c, `tree-${ID.dr}`));
    expect(colourOf(get(c, `value-${KEY.burn}`), c)).toBe(role('text'));
    expect(textOf(get(c, `entry-${KEY.burn}`))).toContain('ᵒ');
    expect(textOf(get(c, `source-${KEY.burn}`))).toBe('override');
    expect(hoverOf(get(c, `source-${KEY.burn}`))).toBe('league lobby: fuel ×1.03');
  });

  it('an unknown value shows the kit\'s unknown mark with its reason on hover, no spread', async () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${ID.dr}`));
    const cell = get(c, `value-${KEY.ratingsPace}`);
    expect(textOf(cell)).toBe(unknownMark.notApplicable);
    expect(hoverOf(cell)).not.toBe('');
    expect(textOf(find(c, `total-${KEY.ratingsPace}`))).toBe('');
  });

  it('a stale value shows the word stale in red', async () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    const stale = cellWithText(get(c, `entry-${KEY.wear}`), 'stale');
    expect(stale).toBeDefined();
    expect(colourOf(stale, c)).toBe(role('critical'));
    expect(cellWithText(get(c, `entry-${KEY.offset}`), 'stale')).toBeUndefined();
  });

  it('the total spread as stored, beside the value', async () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    // fuel.burnFactor 1 ± 0.04 (a factor: shown as stored)
    expect(textOf(get(c, `total-${KEY.burn}`))).toContain('0.04');
  });
});

describe('garage: an entry\'s provenance', () => {
  it('a click opens it: own spread, df, the sensitivities by value ref, the sessions, estimator, game version, against', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    expect(find(c, `prov-${KEY.offset}`)).toBeNull();
    await fireEvent.click(get(c, `entry-${KEY.offset}`));
    const prov = textOf(get(c, `prov-${KEY.offset}`));
    for (const part of ['own', 'df', '8', 'rating-slope.qualifying', '7', 'car-pace.offset', 'sessions', '9', 'v2', '1.12', 'car-sum-0@f1-25-teams']) expect(prov, part).toContain(part);
    expect(sent).toEqual([]);
  });
});

describe('garage: an override', () => {
  it('set sends one profiles.override.set with the typed value and note, an empty spread left out', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    await fireEvent.click(get(c, `entry-${KEY.burn}`));
    await commit(c, `override-value-${KEY.burn}`, '1.05');
    await commit(c, `override-note-${KEY.burn}`, 'lobby');
    await fireEvent.click(get(c, `override-set-${KEY.burn}`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.override.set', profile: VER, key: KEY.burn, value: 1.05, note: 'lobby' }]);
  });

  it('a spread typed too is sent as total', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    await fireEvent.click(get(c, `entry-${KEY.burn}`));
    await commit(c, `override-value-${KEY.burn}`, '1.05');
    await commit(c, `override-total-${KEY.burn}`, '0.02');
    await commit(c, `override-note-${KEY.burn}`, 'lobby');
    await fireEvent.click(get(c, `override-set-${KEY.burn}`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.override.set', profile: VER, key: KEY.burn, value: 1.05, total: 0.02, note: 'lobby' }]);
  });

  it('the bridge\'s rejection is shown in amber until the next action', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS, () => Promise.resolve({ ok: false, reason: 'invalid', message: 'rejected: 0.50 to 2.00' }));
    await fireEvent.click(get(c, `tree-${VER}`));
    await fireEvent.click(get(c, `entry-${KEY.burn}`));
    await commit(c, `override-value-${KEY.burn}`, '9');
    await commit(c, `override-note-${KEY.burn}`, 'x');
    await fireEvent.click(get(c, `override-set-${KEY.burn}`));
    await flush();
    expect(sent).toHaveLength(1);
    const rejection = get(c, 'rejection');
    expect(textOf(rejection)).toContain('rejected: 0.50 to 2.00');
    expect(colourOf(cellWithText(rejection, textOf(rejection)) ?? rejection, c)).toBe(role('warning'));
  });

  it('an overridden entry can be cleared: profiles.override.clear', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${ID.dr}`));
    await fireEvent.click(get(c, `entry-${KEY.burn}`));
    await fireEvent.click(get(c, `override-clear-${KEY.burn}`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.override.clear', profile: ID.dr, key: KEY.burn }]);
  });

  it('a learned entry has no clear', async () => {
    const { container: c } = mount(cases.profiles, DRIVERS);
    await fireEvent.click(get(c, `tree-${VER}`));
    await fireEvent.click(get(c, `entry-${KEY.offset}`));
    expect(find(c, `override-clear-${KEY.offset}`)).toBeNull();
  });
});

describe('garage: a new person', () => {
  it('+ person opens a name field whose commit sends one profiles.person.create', async () => {
    const { container: c, sent } = mount(cases.profiles, DRIVERS);
    expect(find(c, 'person-name')).toBeNull();
    await fireEvent.click(get(c, 'person-new'));
    await commit(c, 'person-name', 'Lud');
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.person.create', name: 'Lud' }]);
  });

  it('only in the driver tree', () => {
    const { container: c } = mount(cases.tracks, { tab: 'profiles', type: 'track' });
    expect(find(c, 'person-new')).toBeNull();
  });
});
