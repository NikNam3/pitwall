// @vitest-environment jsdom
// The garage declaration and gallery (race-model Plan 2 Task M9; mockups docs/design/race-model/: profile-browser.html,
// learning-run.html with learning-preview.html as its drill-down, association.html, association-correction.html; C65,
// C73, C74). Each tab has a gallery case, drawn at both sizes. Contract assumed of `Garage.svelte` (props
// `WidgetProps<typeof widget>`): it renders the tab its `tab` option names (the profiles tab on the type its `type` option
// names) and the tab line of buttons `tab-track`, `tab-car`, `tab-tyre`, `tab-driver`, `tab-learn`, `tab-session` (only
// while `association` names an association) and `tab-stored`. Fails until `Garage.svelte` exists (implementation).
import { carId, feedId, PROFILE_TYPES } from '@pitwall/domain';
import { cleanup, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActionsHarness from '../../../test/kit/ActionsHarness.svelte';
import type { ResolvedLink } from '../../kit/types.ts';
import { caseOptions, cases, copyKey, fit, ID } from './fixtures.ts';
import Garage from './Garage.svelte';
// The gallery's cases and fit sizes come from fixtures.ts: only the gallery imports gallery.ts (C69).
import { TABS, widget } from './widget.ts';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const LINK: ResolvedLink = { group: 1, feedId: feedId('20777'), primary: carId(2), compare: [], window: { kind: 'live' } };

describe('garage declaration', () => {
  it('is named garage and titled "Garage"', () => {
    expect([widget.name, widget.title]).toEqual(['garage', 'Garage']);
  });

  it('reads the profiles topics, the stored sessions, the running session\'s association, its cars and the car-driver spans', () => {
    expect(Object.fromEntries(Object.entries(widget.data).map(([key, d]) => [key, d.topic]))).toEqual({
      list: 'profiles.list',
      values: 'profiles.values',
      preview: 'profiles.preview',
      sessions: 'profiles.sessions',
      association: 'profiles.association',
      cars: 'cars.overview',
      driver: 'situation.carDriver',
    });
    // the profiles' list and values are needed by every tab; the rest arrive when they exist (no session, no run)
    for (const key of ['preview', 'sessions', 'association', 'cars', 'driver'] as const) expect('optional' in widget.data[key] && widget.data[key].optional, key).toBe(true);
    for (const key of ['list', 'values'] as const) expect('optional' in widget.data[key], key).toBe(false);
  });

  it('declares the options tab (profiles, learn, session, stored; default profiles) and type (the profile types; default driver)', () => {
    expect(TABS).toEqual(['profiles', 'learn', 'session', 'stored']);
    expect(widget.options.tab).toMatchObject({ kind: 'choice', default: 'profiles', choices: ['profiles', 'learn', 'session', 'stored'] });
    expect(widget.options.type).toMatchObject({ kind: 'choice', default: 'driver', choices: [...PROFILE_TYPES] });
  });

  it('has the mockup sizes: compact 74×12, full 134×31', () => {
    expect(widget.sizes).toEqual({ compact: { minCols: 74, minRows: 12 }, full: { minCols: 134, minRows: 31 } });
  });

  it('sends the profiles.* uiActions, nothing else, and invokes no command (C74)', () => {
    expect([...widget.actions].sort()).toEqual([
      'profiles.association.correct', 'profiles.association.set', 'profiles.exclude', 'profiles.include', 'profiles.learn.preview',
      'profiles.learn.save', 'profiles.override.clear', 'profiles.override.set', 'profiles.person.create',
    ]);
    expect(widget.commands).toEqual([]);
  });
});

/** The element that marks each case's tab as drawn. */
const MARKER: Record<keyof typeof cases, string> = {
  profiles: `tree-${ID.defaults}`,
  tracks: `tree-${ID.suzuka}`,
  learn: `run-row-${ID.dr}`,
  learnRunning: 'learn-progress',
  learnEmpty: 'learn-run',
  session: 'car-0',
  stored: 'stored-row-suzuka-r',
  copies: `entry-${copyKey('short')}`,
};

describe('garage gallery', () => {
  it('a case per tab: the driver profiles (the baseline), the track profiles, the learning run, a run in progress, no run, the session\'s association, the stored sessions; and a per-setting entry\'s copies (M9b)', () => {
    expect(Object.keys(cases)).toEqual(['profiles', 'tracks', 'learn', 'learnRunning', 'learnEmpty', 'session', 'stored', 'copies']);
    expect(caseOptions).toEqual({
      profiles: { tab: 'profiles', type: 'driver' },
      tracks: { tab: 'profiles', type: 'track' },
      learn: { tab: 'learn' },
      learnRunning: { tab: 'learn' },
      learnEmpty: { tab: 'learn' },
      session: { tab: 'session' },
      stored: { tab: 'stored' },
      copies: { tab: 'profiles', type: 'driver' },
    });
  });

  it('fits at both mode minimums', () => {
    for (const [mode, s] of Object.entries(widget.sizes)) expect(fit, mode).toContainEqual({ mode, cols: s.minCols, rows: s.minRows });
  });

  it('each case draws its tab at both sizes, the tab line above it', () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('PROD', false);
    for (const [name, data] of Object.entries(cases)) {
      for (const size of fit) {
        const { container } = render(ActionsHarness, {
          send: () => Promise.resolve({ ok: true }),
          actions: widget.actions,
          component: Garage as unknown as Component<Record<string, unknown>>,
          widgetProps: { data, options: caseOptions[name as keyof typeof cases], size: { ...size, px: { width: size.cols * 8, height: size.rows * 19.6 }, dpr: 1 }, link: LINK },
        });
        const where = `${name} ${size.mode} ${size.cols}×${size.rows}`;
        for (const tab of ['track', 'car', 'tyre', 'driver', 'learn', 'stored']) expect(container.querySelector(`[data-testid="tab-${tab}"]`), `${where}: tab-${tab}`).not.toBeNull();
        expect(container.querySelector('[data-testid="tab-session"]') !== null, `${where}: tab-session only while a session runs`).toBe(name === 'session');
        expect(container.querySelector(`[data-testid="${MARKER[name as keyof typeof cases]}"]`), where).not.toBeNull();
        cleanup();
      }
    }
  });
});
