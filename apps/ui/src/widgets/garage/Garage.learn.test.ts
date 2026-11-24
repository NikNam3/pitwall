// @vitest-environment jsdom
// The garage's learn tab (race-model Plan 2 Task M9; R33, R37: learning always fits everything; mockups
// docs/design/race-model/learning-run.html, round 2 as drawn, with learning-preview.html as a profile's drill-down;
// C62a, C65, C73, C74). Contract assumed of `Garage.svelte` with option `tab: 'learn'`:
//  - `learn-sessions`: the run's used sessions of the stored ones, `<used>/<stored>` (`profiles.preview`'s
//    `sessions.used`, `profiles.sessions`); `learn-fresh`: `new <n>` (`sessions.fresh`);
//  - the hyperparameter fields `hyper-ai`, `hyper-human` (half-lives, days), `hyper-nu` (ν): the run's `hyper`, else
//    the domain's `LEARN_HYPER_DEFAULTS`; a draft is window-local (C73);
//  - the session choice (C62a: the user picks the sessions; C73: a window-local draft, rebuilt on reload): per stored
//    session of `profiles.sessions`, in its order, a row `learn-session-<sessionUid>` with a toggle
//    `learn-choose-<sessionUid>` (`[x]` chosen, `[ ]` left out), every session chosen at first; a click flips it and
//    sends nothing;
//  - `learn-run` (`fit everything`) sends one `profiles.learn.preview { sessions, hyper }`: exactly the chosen stored
//    sessions, in `profiles.sessions`' order (the bridge skips what learning may not read and reports why), the fields'
//    values;
//  - `learn-save` (`save all`) sends one `profiles.learn.save { preview: <the run's fingerprint> }`; absent without a
//    run and while the run computes;
//  - while the run computes (`progress`) `learn-progress` shows `measure <measured>/<toMeasure>` and
//    `estimate <estimated>/<toEstimate>`, no summary;
//  - the summary: the filters `filter-new` (`new sessions`, shown first), `filter-moved` (`moved ≥ 0.5σ`), `filter-all`,
//    window-local (`aria-selected` on the shown one; a click sends nothing): rows `run-row-<profileId>` of the summary
//    whose profile is `fresh`, whose `largest.dSigma` ≥ 0.5, or all; grouped by type (drivers, cars, track, tyres),
//    within a group by `largest.dSigma`, largest first. A row: the profile's name, `moved`, the largest move's key, its
//    old value `run-old-<profileId>` (amber when declared) → new, Δσ as the topic gives it, `new` when fresh, `stale`
//    in `critical` when stale;
//  - a click on a row opens the profile's drill-down `drill` (window-local, learning-preview.html): `drill-head` with the
//    profile's name; per key of its `previous` and `next` a row `drill-value-<key>` in key order, its old value
//    `drill-old-<key>` (amber when declared) → new; one selected entry (`aria-selected`), at first the summary's largest move, a click selects another; per
//    session of `perSession` a row `drill-session-<sessionUid>`: a skipped one its reason (`excluded`, `open round`,
//    `not driven`, `equal cars`, `realism`, `not dry`), the others their own value of the selected entry; a toggle
//    `drill-toggle-<sessionUid>` on a used or excluded session (`[x]` used, `[ ]` excluded) sends `profiles.exclude` or
//    `profiles.include` for the profile and the session; no toggle on a session skipped for another reason; `drill-back`
//    returns to the summary;
//  - a rejected action shows the bridge's message in `rejection`, in `warning`.
// Fails until `Garage.svelte` exists (implementation).
import type { ActionOutcome, UiAction } from '@pitwall/contracts';
import { carId, feedId, LEARN_HYPER_DEFAULTS, type SessionRef } from '@pitwall/domain';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActionsHarness from '../../../test/kit/ActionsHarness.svelte';
import type { ResolvedLink } from '../../kit/types.ts';
import { role } from '../../theme/index.ts';
import { ai, car, cases, HYPER, ID, KEY, RUN, S, storedSessions, SUMMARY, tyre } from './fixtures.ts';
import Garage from './Garage.svelte';
import { widget } from './widget.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const FULL = { mode: 'full', cols: 134, rows: 31, px: { width: 134 * 8, height: 31 * 19.6 }, dpr: 1 } as const;
const LINK: ResolvedLink = { group: 1, feedId: feedId('20777'), primary: carId(2), compare: [], window: { kind: 'live' } };
const LEARN = { tab: 'learn', type: 'driver' };

function mount(data: Record<string, unknown>, respond: () => Promise<ActionOutcome> = () => Promise.resolve({ ok: true })) {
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
    widgetProps: { data, options: LEARN, size: FULL, link: LINK },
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
async function commit(c: HTMLElement, id: string, value: string): Promise<void> {
  const field = get<HTMLInputElement>(c, id);
  await fireEvent.input(field, { target: { value } });
  await fireEvent.change(field, { target: { value } });
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const ALL_STORED = storedSessions.sessions.map((s: { ref: SessionRef }) => s.ref);

describe('garage learn: the run\'s inputs', () => {
  it('sessions used of stored, the new ones; the hyperparameters of the run', () => {
    const { container: c } = mount(cases.learn);
    expect(textOf(get(c, 'learn-sessions'))).toContain('5/6');
    expect(textOf(get(c, 'learn-fresh'))).toContain('new 2');
    expect(get<HTMLInputElement>(c, 'hyper-ai').value).toBe('365');
    expect(get<HTMLInputElement>(c, 'hyper-human').value).toBe('90');
    expect(get<HTMLInputElement>(c, 'hyper-nu').value).toBe('4');
  });

  it('fit everything sends one profiles.learn.preview: every stored session, the default hyperparameters without a run', async () => {
    const { container: c, sent } = mount(cases.learnEmpty);
    expect(get<HTMLInputElement>(c, 'hyper-ai').value).toBe(String(LEARN_HYPER_DEFAULTS.halfLifeAiDays));
    await fireEvent.click(get(c, 'learn-run'));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.learn.preview', sessions: ALL_STORED, hyper: LEARN_HYPER_DEFAULTS }]);
  });

  it('the edited hyperparameters go with it; editing alone sends nothing (window-local)', async () => {
    const { container: c, sent } = mount(cases.learn);
    await commit(c, 'hyper-ai', '200');
    await commit(c, 'hyper-human', '60');
    await commit(c, 'hyper-nu', '6');
    expect(sent).toEqual([]);
    await fireEvent.click(get(c, 'learn-run'));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.learn.preview', sessions: ALL_STORED, hyper: { halfLifeAiDays: 200, halfLifeHumanDays: 60, nu: 6 } }]);
  });

  it('save all sends one profiles.learn.save naming the run\'s fingerprint', async () => {
    const { container: c, sent } = mount(cases.learn);
    await fireEvent.click(get(c, 'learn-save'));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.learn.save', preview: RUN.fingerprint }]);
  });

  it('no save all without a run, nor while it computes; the progress instead of the summary', () => {
    let { container: c } = mount(cases.learnEmpty);
    expect(find(c, 'learn-save')).toBeNull();
    cleanup();
    ({ container: c } = mount(cases.learnRunning));
    expect(find(c, 'learn-save')).toBeNull();
    const progress = textOf(get(c, 'learn-progress'));
    expect(progress).toContain('measure 2/3');
    expect(progress).toContain('estimate 0/22');
    expect(ids(c, 'run-row-')).toEqual([]);
  });

  it('the bridge\'s rejection is shown in amber', async () => {
    const { container: c } = mount(cases.learn, () => Promise.resolve({ ok: false, reason: 'notYet', message: 'a run is computing' }));
    await fireEvent.click(get(c, 'learn-run'));
    await flush();
    const rejection = get(c, 'rejection');
    expect(textOf(rejection)).toContain('a run is computing');
    expect(colourOf(cellWithText(rejection, textOf(rejection)) ?? rejection, c)).toBe(role('warning'));
  });
});

describe('garage learn: the session choice (the user picks the sessions, window-local)', () => {
  const UIDS = ALL_STORED.map((s) => s.sessionUid);

  it('each stored session toggles in and out, all in by default, window-local: nothing is sent until fit everything', async () => {
    const { container: c, sent } = mount(cases.learn);
    expect(ids(c, 'learn-session-')).toEqual(UIDS);
    for (const uid of UIDS) expect(textOf(get(c, `learn-choose-${uid}`)), uid).toBe('[x]');
    await fireEvent.click(get(c, `learn-choose-${S.monzaR.sessionUid}`));
    expect(textOf(get(c, `learn-choose-${S.monzaR.sessionUid}`))).toBe('[ ]');
    await fireEvent.click(get(c, `learn-choose-${S.monzaR.sessionUid}`));
    expect(textOf(get(c, `learn-choose-${S.monzaR.sessionUid}`))).toBe('[x]');
    await fireEvent.click(get(c, `learn-choose-${S.texasQ.sessionUid}`));
    await flush();
    expect(sent).toEqual([]);
    // rebuilt on reload: a new window starts with every session chosen
    cleanup();
    const { container: again } = mount(cases.learn);
    expect(textOf(get(again, `learn-choose-${S.texasQ.sessionUid}`))).toBe('[x]');
  });

  it('fit everything sends exactly the chosen sessions, in the stored order', async () => {
    const { container: c, sent } = mount(cases.learn);
    await fireEvent.click(get(c, `learn-choose-${S.texasQ.sessionUid}`));
    await fireEvent.click(get(c, `learn-choose-${S.suzukaFp.sessionUid}`));
    await fireEvent.click(get(c, 'learn-run'));
    await flush();
    expect(sent).toEqual([{
      kind: 'profiles.learn.preview',
      sessions: ALL_STORED.filter((s) => s.sessionUid !== S.texasQ.sessionUid && s.sessionUid !== S.suzukaFp.sessionUid),
      hyper: HYPER,
    }]);
  });

  it('with every session left out, fit everything sends an empty list', async () => {
    const { container: c, sent } = mount(cases.learnEmpty);
    for (const uid of UIDS) await fireEvent.click(get(c, `learn-choose-${uid}`));
    await fireEvent.click(get(c, 'learn-run'));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.learn.preview', sessions: [], hyper: LEARN_HYPER_DEFAULTS }]);
  });
});

describe('garage learn: the summary and its filters (window-local)', () => {
  const NEW_ROWS = [ai('Colapinto'), ai('Tsunoda'), ID.dr, ID.asym, car(3), car(5), ID.suzuka, tyre(19)];

  it('new sessions first: the fresh profiles, grouped by type, the largest move first', () => {
    const { container: c } = mount(cases.learn);
    expect(get(c, 'filter-new').getAttribute('aria-selected')).toBe('true');
    expect(ids(c, 'run-row-')).toEqual(NEW_ROWS);
  });

  it('moved ≥ 0.5σ, and all; a filter sends nothing', async () => {
    const { container: c, sent } = mount(cases.learn);
    await fireEvent.click(get(c, 'filter-moved'));
    expect(get(c, 'filter-moved').getAttribute('aria-selected')).toBe('true');
    expect(ids(c, 'run-row-')).toEqual([ai('Colapinto'), ai('Tsunoda'), ID.dr, ID.asym, car(3), car(5), tyre(19)]);
    await fireEvent.click(get(c, 'filter-all'));
    expect(ids(c, 'run-row-')).toEqual([ai('Colapinto'), ai('Tsunoda'), ID.dr, ID.asym, ai('Leclerc'), car(3), car(5), ID.suzuka, ID.texas, tyre(19)]);
    expect(ids(c, 'run-row-')).toHaveLength(SUMMARY.length);
    expect(sent).toEqual([]);
  });

  it('a row: name, moved, the largest move\'s key, Δσ from the topic, new; a declared old value amber; stale in red', async () => {
    const { container: c } = mount(cases.learn);
    const dr = textOf(get(c, `run-row-${ID.dr}`));
    for (const part of ['DR', '6', KEY.offset, '0.9', 'new']) expect(dr, part).toContain(part);
    expect(colourOf(get(c, `run-old-${ID.suzuka}`), c)).toBe(role('warning'));
    expect(colourOf(get(c, `run-old-${ID.dr}`), c)).not.toBe(role('warning'));
    await fireEvent.click(get(c, 'filter-all'));
    const texas = get(c, `run-row-${ID.texas}`);
    expect(textOf(texas)).not.toContain('new');
    expect(colourOf(cellWithText(texas, 'stale'), c)).toBe(role('critical'));
  });
});

describe('garage learn: a profile\'s drill-down (learning-preview.html)', () => {
  it('a row opens it: old → new per entry, the largest move selected, per session its own value or why it was skipped', async () => {
    const { container: c, sent } = mount(cases.learn);
    await fireEvent.click(get(c, `run-row-${ID.dr}`));
    expect(find(c, 'drill')).not.toBeNull();
    expect(textOf(get(c, 'drill-head'))).toContain('DR');
    expect(ids(c, 'drill-value-')).toEqual([KEY.offset, KEY.burn, KEY.imperfectionShape].sort());
    expect(get(c, `drill-value-${KEY.offset}`).getAttribute('aria-selected')).toBe('true');
    // imperfection.shape's old value is declared: amber
    expect(colourOf(get(c, `drill-old-${KEY.imperfectionShape}`), c)).toBe(role('warning'));
    expect(colourOf(get(c, `drill-old-${KEY.offset}`), c)).not.toBe(role('warning'));
    expect(ids(c, 'drill-session-')).toEqual([S.texasR, S.texasQ, S.monzaR, S.suzukaR, S.suzukaFp].map((s) => s.sessionUid));
    expect(textOf(get(c, `drill-session-${S.monzaR.sessionUid}`))).toContain('excluded');
    expect(textOf(get(c, `drill-session-${S.suzukaR.sessionUid}`))).toContain('open round');
    expect(textOf(get(c, `drill-session-${S.suzukaFp.sessionUid}`))).toContain('not driven');
    expect(sent).toEqual([]);
  });

  it('a click selects another entry', async () => {
    const { container: c } = mount(cases.learn);
    await fireEvent.click(get(c, `run-row-${ID.dr}`));
    await fireEvent.click(get(c, `drill-value-${KEY.burn}`));
    expect(get(c, `drill-value-${KEY.burn}`).getAttribute('aria-selected')).toBe('true');
    expect(get(c, `drill-value-${KEY.offset}`).getAttribute('aria-selected')).not.toBe('true');
  });

  it('a used session\'s toggle sends profiles.exclude, an excluded one\'s profiles.include; none on a session skipped otherwise', async () => {
    const { container: c, sent } = mount(cases.learn);
    await fireEvent.click(get(c, `run-row-${ID.dr}`));
    expect(textOf(get(c, `drill-toggle-${S.texasR.sessionUid}`))).toBe('[x]');
    expect(textOf(get(c, `drill-toggle-${S.monzaR.sessionUid}`))).toBe('[ ]');
    expect(find(c, `drill-toggle-${S.suzukaR.sessionUid}`)).toBeNull();
    expect(find(c, `drill-toggle-${S.suzukaFp.sessionUid}`)).toBeNull();
    await fireEvent.click(get(c, `drill-toggle-${S.texasR.sessionUid}`));
    await fireEvent.click(get(c, `drill-toggle-${S.monzaR.sessionUid}`));
    await flush();
    expect(sent).toEqual([
      { kind: 'profiles.exclude', profile: ID.dr, session: S.texasR },
      { kind: 'profiles.include', profile: ID.dr, session: S.monzaR },
    ]);
  });

  it('back returns to the summary', async () => {
    const { container: c } = mount(cases.learn);
    await fireEvent.click(get(c, `run-row-${ID.dr}`));
    await fireEvent.click(get(c, 'drill-back'));
    expect(find(c, 'drill')).toBeNull();
    expect(find(c, `run-row-${ID.dr}`)).not.toBeNull();
  });
});
