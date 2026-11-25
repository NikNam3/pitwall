// @vitest-environment jsdom
// The garage's profiles tab, a per-setting entry's copies (race-model Plan 2 Task M9b; user's answer Q6 A,
// docs/superpowers/plans/2026-11-24-race-model-plan-2-questions.md; R68; C65, C68, C73, C74). Contract assumed of
// `Garage.svelte`, beyond `Garage.profiles.test.ts`'s:
//  - an entry with the race-length condition (its declaration in `profiles.values.entries` lists `raceLength`) holds a
//    shared value `<key>` and six copies `<key>#<rl>`. The entry list shows the shared row `entry-<key>` and, directly
//    under it in `RACE_LENGTHS` order, a row `entry-<key>#<rl>` for each copy with data of its own, as the topic carries
//    it: a value resolved from an override, or a learned value without `noData`. A declared copy, or a learned one with
//    `noData`, has no row. Every other key keeps its place in key order;
//  - a copy row is a value row (value, ᵒ, spread, unit, source, stale) whose key cell shows the copy's race-length
//    setting (its label, through the kit's format, C68), not the full key; it opens its provenance and override fields
//    like any row, keyed by the copy key;
//  - an override set from the shared row sends the shared key (the bridge writes it to every copy, Q6 A); from a copy row
//    the copy key; a copy row with an override clears the copy key.
// The selection is the panel's only work (C65): it reads `resolvedFrom` and `source.noData`, nothing else.
// Fails until `rows.ts` and `Garage.svelte` select the copies (implementation).
import type { ActionOutcome, UiAction } from '@pitwall/contracts';
import { carId, feedId, RACE_LENGTHS, type RaceLength } from '@pitwall/domain';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ActionsHarness from '../../../test/kit/ActionsHarness.svelte';
import type { ResolvedLink } from '../../kit/types.ts';
import { caseOptions, cases, copyKey, ID, KEY, PER_SETTING, values, valuesWithCopies } from './fixtures.ts';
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

const find = (c: HTMLElement, id: string): HTMLElement | null => c.querySelector<HTMLElement>(`[data-testid="${CSS.escape(id)}"]`);
function get(c: HTMLElement, id: string): HTMLElement {
  const el = find(c, id);
  if (el === null) throw new Error(`no ${id}`);
  return el;
}
const textOf = (el: Element | null): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const entryKeys = (c: HTMLElement): string[] => [...c.querySelectorAll('[data-testid^="entry-"]')].map((e) => e.getAttribute('data-testid')?.slice('entry-'.length) ?? '');
async function commit(c: HTMLElement, id: string, value: string): Promise<void> {
  const field = get(c, id) as HTMLInputElement;
  await fireEvent.input(field, { target: { value } });
  await fireEvent.change(field, { target: { value } });
}
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A race-length setting's label as the plan board shows it (the wording the kit's format is asked to hold, C68). */
const LABELS: Record<RaceLength, string> = { veryShort: 'very short', short: 'short', medium: 'medium', mediumLong: 'medium long', long: 'long', full: 'full' };

const copies = () => mount(cases.copies, caseOptions.copies);

describe('garage: a per-setting entry shows its shared value and only the copies with data (Q6 A)', () => {
  it('the shared row, then the copies with data of their own (learned without noData, or overridden) in RACE_LENGTHS order; every other key in key order', () => {
    const { container: c } = copies();
    const others = Object.keys(values.byProfile[ID.defaults] ?? {}).sort();
    const shown = RACE_LENGTHS.filter((rl) => (PER_SETTING.shown as readonly string[]).includes(rl)).map(copyKey);
    const at = others.findIndex((k) => k > KEY.raceMode);
    expect(entryKeys(c)).toEqual([...others.slice(0, at), KEY.raceMode, ...shown, ...others.slice(at)]);
    for (const rl of PER_SETTING.hidden) expect(find(c, `entry-${copyKey(rl)}`), rl).toBeNull();
  });

  it('the copies the topic gives data of its own are exactly those the fixture names', () => {
    // guards the fixture: shown = override, or learned without noData
    const byKey = valuesWithCopies.byProfile[ID.defaults] ?? {};
    const own = RACE_LENGTHS.filter((rl) => {
      const v = byKey[copyKey(rl)];
      return v !== undefined && (v.resolvedFrom === 'override' || (v.resolvedFrom === 'learned' && !(v.source.kind === 'learned' && v.source.noData === true)));
    });
    expect(own).toEqual([...PER_SETTING.shown]);
  });

  it('a copy row shows its setting\'s label, not the full key, with its value, spread and source', () => {
    const { container: c } = copies();
    for (const rl of PER_SETTING.shown) {
      const row = textOf(get(c, `entry-${copyKey(rl)}`));
      expect(row, rl).toContain(LABELS[rl]);
      expect(row, rl).not.toContain('#');
      expect(find(c, `value-${copyKey(rl)}`), rl).not.toBeNull();
      expect(find(c, `total-${copyKey(rl)}`), rl).not.toBeNull();
      expect(find(c, `source-${copyKey(rl)}`), rl).not.toBeNull();
    }
    expect(textOf(get(c, `entry-${copyKey('long')}`))).toContain('ᵒ');
    expect(textOf(get(c, `source-${copyKey('long')}`))).toBe('override');
    expect(textOf(get(c, `source-${copyKey('short')}`))).toContain('learned 3');
    expect(textOf(get(c, `entry-${KEY.raceMode}`))).toContain(KEY.raceMode);
  });

  it('an entry without the race-length condition keeps every key it holds (no selection)', () => {
    const { container: c } = mount(cases.profiles, caseOptions.profiles);
    expect(entryKeys(c)).toEqual(Object.keys(values.byProfile[ID.defaults] ?? {}).sort());
  });
});

describe('garage: an override from a shared row sends the shared key, from a copy row the copy key', () => {
  it('the shared row: profiles.override.set on the shared key', async () => {
    const { container: c, sent } = copies();
    await fireEvent.click(get(c, `entry-${KEY.raceMode}`));
    await commit(c, `override-value-${KEY.raceMode}`, '0.3');
    await commit(c, `override-note-${KEY.raceMode}`, 'all lengths');
    await fireEvent.click(get(c, `override-set-${KEY.raceMode}`));
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'profiles.override.set', profile: ID.defaults, key: KEY.raceMode, note: 'all lengths' });
  });

  it('a copy row: profiles.override.set on the copy key', async () => {
    const { container: c, sent } = copies();
    const key = copyKey('short');
    await fireEvent.click(get(c, `entry-${key}`));
    expect(find(c, `prov-${key}`)).not.toBeNull();
    await commit(c, `override-value-${key}`, '0.5');
    await commit(c, `override-note-${key}`, 'short only');
    await fireEvent.click(get(c, `override-set-${key}`));
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ kind: 'profiles.override.set', profile: ID.defaults, key, note: 'short only' });
  });

  it('an overridden copy row: profiles.override.clear on the copy key', async () => {
    const { container: c, sent } = copies();
    const key = copyKey('long');
    await fireEvent.click(get(c, `entry-${key}`));
    await fireEvent.click(get(c, `override-clear-${key}`));
    await flush();
    expect(sent).toEqual([{ kind: 'profiles.override.clear', profile: ID.defaults, key }]);
  });
});
