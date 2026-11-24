// @vitest-environment jsdom
// The garage's session and stored tabs (race-model Plan 2 Task M9; C62c, C76; mockups docs/design/race-model/
// association.html and association-correction.html, round 1 Q5 = A; C65, C66, C73, C74). Contract assumed of
// `Garage.svelte`:
//  - session tab (option `tab: 'session'`, only while `profiles.association` names an association; without one the
//    panel shows the profiles tab and no `tab-session`): `role-track` with the track profile's name; per actual compound
//    of the association `role-tyre-<compound>` with its profile's name; per car slot of the association, in slot order,
//    a row `car-<slot>`: the race number and the team (`cars.overview`, kit `teamName`), the car profile's name, the AI
//    driver's name (`–` without one), the person `person-<slot>` and NOW `now-<slot>` (`AI` or `human`, the car's open
//    `car-driver` span). The person: the profile's name; none named: `unassigned` in `warning` where the presentation
//    table's row for the car's `car-driver` kind shows it (human), else `–` (C66);
//  - a click on `person-<slot>` opens the picker `picker-<slot>` (window-local, C73): `pick-<slot>-none`, then a
//    `pick-<slot>-<profileId>` per person (`driver:person:*`) in `profiles.list` order; a pick sends one
//    `profiles.association.set { feedId: <the panel's link feed>, role: { kind: 'humanDriver', car }, profile }` (`none`:
//    `profile: null`); the bridge's rejection shows in `rejection`, in `warning`;
//  - stored tab (option `tab: 'stored'`): per stored session of `profiles.sessions`, in its order, a row
//    `stored-row-<sessionUid>`: the day (kit `formatDay`), the kind (`FP`, `Q`, `R`), the track (kit `formatTrack`), the
//    unassigned count in `warning` (none when 0), `ᶜ` with a correction, `open` while open. No session shown at first;
//    a click shows one (window-local): `stored-head` with its kind, day, track, session uid and weekend id;
//    `stored-role-track`; per slot `stored-car-<slot>` with its race number, team, AI driver, person
//    `stored-person-<slot>` (as above; `unassigned` in `warning` where the slot drove human laps), its human and AI laps,
//    and `corrected` where a correction names the slot's human role; `stored-stale`: per profile of the session's
//    `stale`, its name and count in `critical`. A click on `stored-person-<slot>` opens `stored-picker-<slot>` with
//    `stored-pick-<slot>-none` and `stored-pick-<slot>-<profileId>`; a pick sends one `profiles.association.correct
//    { session, role: { kind: 'humanDriver', car }, profile }`.
// Fails until `Garage.svelte` exists (implementation) and the topic `profiles.sessions` exists (supervisor).
import type { ActionOutcome, UiAction } from '@pitwall/contracts';
import { carId, feedId } from '@pitwall/domain';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActionsHarness from '../../../test/kit/ActionsHarness.svelte';
import { teamName } from '../../kit/text.ts';
import type { ResolvedLink } from '../../kit/types.ts';
import { formatDay, formatTrack } from '../../kit/values/format.ts';
import { role } from '../../theme/index.ts';
import { cases, driverSpans, GRID, ID, S, SLOT, storedSessions, TEXAS, TEXAS_R, TYRES } from './fixtures.ts';
import Garage from './Garage.svelte';
import { widget } from './widget.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const FULL = { mode: 'full', cols: 134, rows: 31, px: { width: 134 * 8, height: 31 * 19.6 }, dpr: 1 } as const;
const FEED = feedId('20777');
const LINK: ResolvedLink = { group: 1, feedId: FEED, primary: carId(SLOT.kuh), compare: [], window: { kind: 'live' } };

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
function colourOf(el: HTMLElement | null | undefined, stop: HTMLElement): string {
  for (let e: HTMLElement | null = el ?? null; e !== null && e !== stop.parentElement; e = e.parentElement) {
    if (e.style.color !== '') return e.style.color;
  }
  return '';
}
const cellWithText = (scope: HTMLElement, t: string): HTMLElement | undefined =>
  [...scope.querySelectorAll<HTMLElement>('*')].reverse().find((e) => (e.textContent ?? '').trim() === t);
const ids = (c: HTMLElement, prefix: string): string[] =>
  [...c.querySelectorAll(`[data-testid^="${prefix}"]`)].map((e) => e.getAttribute('data-testid')?.slice(prefix.length) ?? '');
const flush = () => new Promise((r) => setTimeout(r, 0));

const SESSION = { tab: 'session', type: 'driver' };
const STORED = { tab: 'stored', type: 'driver' };
const humanRole = (slot: number) => ({ kind: 'humanDriver' as const, car: carId(slot) });

describe('garage session tab: the running session\'s association', () => {
  it('only while a session runs: without an association the panel shows the profiles and no session tab', () => {
    const { container: c } = mount(cases.profiles, SESSION);
    expect(find(c, 'tab-session')).toBeNull();
    expect(find(c, 'car-0')).toBeNull();
    expect(find(c, `tree-${ID.defaults}`)).not.toBeNull();
  });

  it('the track and tyre roles; per slot its number, team, car, AI driver, person and NOW', () => {
    const { container: c } = mount(cases.session, SESSION);
    expect(get(c, 'tab-session').getAttribute('aria-selected')).toBe('true');
    expect(textOf(get(c, 'role-track'))).toContain('Suzuka');
    for (const [id, name] of TYRES) expect(textOf(get(c, `role-tyre-${id}`)), name).toContain(name);
    expect(ids(c, 'car-')).toEqual(GRID.map((_, i) => String(i)));
    const ver = textOf(get(c, `car-${SLOT.ver}`));
    for (const part of ['1', 'Red Bull', 'Verstappen']) expect(ver, part).toContain(part);
    expect(textOf(get(c, `person-${SLOT.ver}`))).toBe('–');
    expect(textOf(get(c, `now-${SLOT.ver}`))).toBe('AI');
    const dr = textOf(get(c, `car-${SLOT.dr}`));
    for (const part of ['16', teamName(1)]) expect(dr, part).toContain(part);
    expect(textOf(get(c, `person-${SLOT.dr}`))).toBe('DR');
    expect(textOf(get(c, `now-${SLOT.dr}`))).toBe('human');
  });

  it('a human-driven car without a person: unassigned in amber; the same car AI-driven: –', () => {
    let { container: c } = mount(cases.session, SESSION);
    const cell = get(c, `person-${SLOT.wil55}`);
    expect(textOf(cell)).toBe('unassigned');
    expect(colourOf(cellWithText(cell, 'unassigned') ?? cell, c)).toBe(role('warning'));
    cleanup();
    ({ container: c } = mount({ ...cases.session, driver: driverSpans(() => 'ai') }, SESSION));
    expect(textOf(get(c, `person-${SLOT.wil55}`))).toBe('–');
    expect(textOf(get(c, `now-${SLOT.wil55}`))).toBe('AI');
  });

  it('the picker: none, then the persons; a pick sends one profiles.association.set with the panel\'s feed', async () => {
    const { container: c, sent } = mount(cases.session, SESSION);
    expect(find(c, `picker-${SLOT.wil55}`)).toBeNull();
    await fireEvent.click(get(c, `person-${SLOT.wil55}`));
    expect(ids(c, `pick-${SLOT.wil55}-`)).toEqual(['none', ID.asym, ID.dr, ID.kuh]);
    expect(sent).toEqual([]);
    await fireEvent.click(get(c, `pick-${SLOT.wil55}-${ID.dr}`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.association.set', feedId: FEED, role: humanRole(SLOT.wil55), profile: ID.dr }]);
  });

  it('none sends profile null', async () => {
    const { container: c, sent } = mount(cases.session, SESSION);
    await fireEvent.click(get(c, `person-${SLOT.asym}`));
    await fireEvent.click(get(c, `pick-${SLOT.asym}-none`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.association.set', feedId: FEED, role: humanRole(SLOT.asym), profile: null }]);
  });

  it('the bridge\'s rejection is shown in amber', async () => {
    const { container: c } = mount(cases.session, SESSION, () => Promise.resolve({ ok: false, reason: 'invalid', message: 'no such profile' }));
    await fireEvent.click(get(c, `person-${SLOT.wil55}`));
    await fireEvent.click(get(c, `pick-${SLOT.wil55}-${ID.kuh}`));
    await flush();
    const rejection = get(c, 'rejection');
    expect(textOf(rejection)).toContain('no such profile');
    expect(colourOf(cellWithText(rejection, textOf(rejection)) ?? rejection, c)).toBe(role('warning'));
  });
});

describe('garage stored tab: the stored sessions and their correction', () => {
  it('every stored session: day, kind, track, unassigned in amber, ᶜ when corrected, open while open', () => {
    const { container: c } = mount(cases.stored, STORED);
    expect(get(c, 'tab-stored').getAttribute('aria-selected')).toBe('true');
    expect(ids(c, 'stored-row-')).toEqual(storedSessions.sessions.map((s: { ref: { sessionUid: string } }) => s.ref.sessionUid));
    const texas = get(c, `stored-row-${S.texasR.sessionUid}`);
    for (const part of [formatDay(TEXAS_R.startedAt), 'R', formatTrack(TEXAS), 'ᶜ']) expect(textOf(texas), part).toContain(part);
    expect(colourOf(cellWithText(texas, '2'), c)).toBe(role('warning'));
    expect(textOf(get(c, `stored-row-${S.suzukaR.sessionUid}`))).toContain('open');
    expect(textOf(get(c, `stored-row-${S.suzukaFp.sessionUid}`))).toContain('FP');
    expect(textOf(get(c, `stored-row-${S.suzukaQ.sessionUid}`))).toContain('Q');
    expect(textOf(get(c, `stored-row-${S.texasQ.sessionUid}`))).not.toContain('ᶜ');
    expect(find(c, 'stored-head')).toBeNull();
  });

  it('a click shows its final association: head, track, per slot laps in each role, corrected; the stale counts in red', async () => {
    const { container: c, sent } = mount(cases.stored, STORED);
    await fireEvent.click(get(c, `stored-row-${S.texasR.sessionUid}`));
    const head = textOf(get(c, 'stored-head'));
    for (const part of ['R', formatDay(TEXAS_R.startedAt), formatTrack(TEXAS), S.texasR.sessionUid, S.texasR.weekendId]) expect(head, part).toContain(part);
    expect(textOf(get(c, 'stored-role-track'))).toContain('Texas');
    const mcl = textOf(get(c, `stored-car-${SLOT.mcl81}`));
    for (const part of ['81', 'McLaren', 'Piastri', '30', '26']) expect(mcl, part).toContain(part);
    expect(textOf(get(c, `stored-person-${SLOT.mcl81}`))).toBe('unassigned');
    expect(textOf(get(c, `stored-person-${SLOT.ver}`))).toBe('–');
    expect(textOf(get(c, `stored-car-${SLOT.dr}`))).toContain('corrected');
    expect(textOf(get(c, `stored-car-${SLOT.asym}`))).not.toContain('corrected');
    const stale = get(c, 'stored-stale');
    for (const part of ['DR', '4', 'driver defaults', '6']) expect(textOf(stale), part).toContain(part);
    expect(colourOf(cellWithText(stale, '4'), c)).toBe(role('critical'));
    expect(sent).toEqual([]);
  });

  it('a pick sends one profiles.association.correct naming the session, the role and the person', async () => {
    const { container: c, sent } = mount(cases.stored, STORED);
    await fireEvent.click(get(c, `stored-row-${S.texasR.sessionUid}`));
    await fireEvent.click(get(c, `stored-person-${SLOT.wil55}`));
    expect(ids(c, `stored-pick-${SLOT.wil55}-`)).toEqual(['none', ID.asym, ID.dr, ID.kuh]);
    await fireEvent.click(get(c, `stored-pick-${SLOT.wil55}-${ID.asym}`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.association.correct', session: S.texasR, role: humanRole(SLOT.wil55), profile: ID.asym }]);
  });

  it('the bridge\'s rejection is shown in amber', async () => {
    const { container: c } = mount(cases.stored, STORED, () => Promise.resolve({ ok: false, reason: 'invalid', message: 'session not stored' }));
    await fireEvent.click(get(c, `stored-row-${S.texasR.sessionUid}`));
    await fireEvent.click(get(c, `stored-person-${SLOT.wil55}`));
    await fireEvent.click(get(c, `stored-pick-${SLOT.wil55}-none`));
    await flush();
    expect(textOf(get(c, 'rejection'))).toContain('session not stored');
  });
});
