<script lang="ts">
  // The garage panel (race-model Plan 2 Task M9; design §9, §15; mockups docs/design/race-model/, round 1 Q1–Q5 = A):
  //  - the profiles of one type (a tab per type): the profile tree beside the shown profile's entries (value ± total
  //    spread as stored, unit, source, stale), an entry's provenance (own spread, df, sensitivities by value ref, sessions,
  //    estimator, game version, against) and its override fields (profile-browser.html);
  //  - learn: the stored sessions the user picks (a window-local choice, C62a, C73), the pipeline's hyperparameters,
  //    `fit everything` and `save all`, the run's progress or its summary by filter (new sessions, moved ≥ 0.5σ, all), a
  //    profile's drill-down with its per-session exclusion (learning-run.html, learning-preview.html);
  //  - session (only while a session runs): the running session's association with the person picker (association.html);
  //  - stored: every stored session, a stored session's final association and its correction (association-correction.html).
  // Every value is the bridge's as its topics carry it; rows.ts selects and formats them (C65). Selections, drafts,
  // filters and pickers are window-local (C73); every edit is one `profiles.*` uiAction through the panel (C74); the
  // bridge's rejection shows on the status line until the next action (C73).
  import type { UiAction } from '@pitwall/contracts';
  import { carId, LEARN_HYPER_DEFAULTS, PROFILE_TYPES, type EntryDeclaration, type EntryKey, type ProfileId, type ProfileType, type ProfileValue } from '@pitwall/domain';
  import { getUiActions } from '../../kit/actions.ts';
  import { openSpanOf } from '../../kit/situation.ts';
  import { teamName } from '../../kit/text.ts';
  import type { WidgetProps } from '../../kit/types.ts';
  import { formatDay, formatRaceLength, formatSessionClock, formatTrack } from '../../kit/values/format.ts';
  import TextCell from '../../kit/values/TextCell.svelte';
  import { role } from '../../theme/index.ts';
  import { dimRole, faintRole, ownRole, plainRole, rejectedRole, unassignedRole } from './emphasis.ts';
  import { CAR, DRILL, ENTRY, GAP, HEAD_LINES, HYPER_FIELD, LEAD, packed, PANE_GAP, RUN, scrolled, SESSION_ROW, STORED, TREE, windowOf, type Mode } from './layout.ts';
  import { presentation, sourceOf, sourceShown, unassignedShown } from './presentation.ts';
  import {
    dSigmaText, entryRowsOf, factorText, FILTERS, personsOf, refKey, sessionLabel, shownSpread, shownValue, summaryGroups, totalsText, treeOf, typedValue, unitMark,
    type Filter, type SummaryRow,
  } from './rows.ts';
  import * as text from './text.ts';
  import type { widget } from './widget.ts';

  let { data, options, size, link }: WidgetProps<typeof widget> = $props();
  const { send } = getUiActions();

  type View = ProfileType | 'learn' | 'session' | 'stored';

  const full = $derived(size.mode === 'full');
  const mode = $derived<Mode>(full ? 'full' : 'compact');
  /** The lines below the tab line and the status line. */
  const body = $derived(Math.max(0, size.rows - HEAD_LINES));

  // ---------------------------------------------------------------- the tab line, the status line

  const association = $derived(data.association?.association ?? null);
  /** The tab the user clicked (window-local, C73); the options' tab until then. */
  let picked = $state<View | null>(null);
  const fromOptions = $derived<View>(options.tab === 'profiles' || (options.tab === 'session' && association === null) ? options.type : options.tab);
  const view = $derived<View>(picked === 'session' && association === null ? options.type : (picked ?? fromOptions));
  const tabs = $derived<View[]>([...PROFILE_TYPES, 'learn', ...(association === null ? [] : (['session'] as const)), 'stored']);
  const isType = (v: View): v is ProfileType => (PROFILE_TYPES as readonly string[]).includes(v);
  const typeCount = (t: ProfileType): number => data.list.profiles.filter((p) => p.type === t).length;

  /** The bridge's message of the last rejected action, until the next action (C73). */
  let rejection = $state<string | null>(null);

  /** Sends one uiAction through the panel; a rejection shows the bridge's message. Resolves whether it was accepted. */
  async function act(action: UiAction): Promise<boolean> {
    rejection = null;
    const outcome = await send(action);
    rejection = outcome.ok ? null : (outcome.message ?? text.rejectedNoReason);
    return outcome.ok;
  }

  function show(v: View): void {
    picked = v;
    openKey = null;
    pickerSlot = null;
    storedPicker = null;
  }

  // ---------------------------------------------------------------- names, declarations, scrolling

  const names = $derived(new Map(data.list.profiles.map((p) => [p.id, p.name])));
  const nameOf = (id: ProfileId | null | undefined): string => (id === null || id === undefined ? text.none : (names.get(id) ?? id));
  const declarations = $derived(new Map<EntryKey, EntryDeclaration>(data.values.entries.map((e) => [e.key, e])));

  /** Each list's scroll offset (window-local, C73). */
  let scroll = $state<Record<string, number>>({});
  const offsetOf = (list: string): number => scroll[list] ?? 0;
  const onWheel = (list: string, count: number, room: number) => (e: WheelEvent): void => {
    scroll = { ...scroll, [list]: scrolled(offsetOf(list), e.deltaY, count, room) };
  };
  const onEnter = (f: () => void) => (e: KeyboardEvent): void => {
    if (e.key === 'Enter') f();
  };

  // ---------------------------------------------------------------- profiles

  const treeType = $derived(isType(view) ? view : null);
  const tree = $derived(treeType === null ? [] : treeOf(data.list, treeType));
  let selectedOf = $state<Partial<Record<ProfileType, ProfileId>>>({});
  const profile = $derived(treeType === null ? undefined : (tree.find((r) => r.id === selectedOf[treeType]) ?? tree[0]));
  const resolved = $derived(profile === undefined ? {} : (data.values.byProfile[profile.id] ?? {}));
  /** The entry list: every key, a per-setting entry's copies only with data of their own (rows.ts, Q6 A). */
  const entryRows = $derived(entryRowsOf(resolved, declarations));
  const entryCols = $derived(ENTRY[mode]);
  /** The entry whose provenance is open (window-local); only the full panel opens one. */
  let openKey = $state<EntryKey | null>(null);
  type OverrideDraft = { value: string; total: string; note: string };
  let drafts = $state<Record<string, OverrideDraft>>({});
  const draftOf = (key: EntryKey): OverrideDraft => drafts[key] ?? { value: '', total: '', note: '' };
  let naming = $state(false);

  const treeRoom = $derived(Math.max(1, body - (treeType === 'driver' ? 1 : 0)));
  const treeWindow = $derived(windowOf(tree, treeRoom, offsetOf(`tree-${treeType ?? ''}`)));

  function selectProfile(id: ProfileId): void {
    if (treeType === null) return;
    selectedOf = { ...selectedOf, [treeType]: id };
    openKey = null;
  }
  function toggleEntry(key: EntryKey): void {
    if (!full) return;
    openKey = openKey === key ? null : key;
  }

  /** The provenance lines of an open entry: label-value pairs (the label faint) packed into the entry table's width. */
  function provenanceLines(v: ProfileValue, decl: EntryDeclaration | undefined): Array<Array<{ label: string; value: string }>> {
    const pair = (t: string): { label: string; value: string } => ({ label: t.slice(0, t.indexOf(' ')), value: t.slice(t.indexOf(' ')) });
    return provenanceTexts(v, decl).map((line) => line.map(pair));
  }
  function provenanceTexts(v: ProfileValue, decl: EntryDeclaration | undefined): string[][] {
    const width = 2 + entryCols.key + 1 + entryCols.value + 2 + entryCols.spread + 1 + entryCols.unit + 1 + entryCols.source - 4;
    const first = [`${text.provenance.own} ${shownSpread(v.own, decl?.unit) || '0'}`, `${text.provenance.df} ${String(v.df)}`];
    const sens = Object.entries(v.sensitivities).map(([ref, f]) => `${ref.slice(ref.indexOf('|') + 1)} ${text.provenance.factor(factorText(f))}`);
    const lines = packed([...first, ...sens], width, 3);
    if (v.source.kind === 'learned') {
      lines.push([`${text.provenance.sessions} ${String(v.source.sessions.length)}`]);
      lines.push(
        packed(
          [
            `${text.provenance.estimator} ${text.provenance.version(v.source.estimatorVersion)}`,
            ...(v.source.gameVersion === null ? [] : [`${text.provenance.game} ${v.source.gameVersion}`]),
            `${text.provenance.against} ${v.source.against}`,
          ],
          width,
          3,
        ).flat(),
      );
    }
    return lines;
  }
  const openBlock = $derived.by(() => {
    if (!full || openKey === null) return undefined;
    const v = resolved[openKey];
    if (v === undefined) return undefined;
    return { key: openKey, value: v, lines: provenanceLines(v, declarations.get(openKey)) };
  });
  const entriesRoom = $derived(Math.max(1, body - (full ? 3 : 2) - (openBlock === undefined ? 0 : openBlock.lines.length + 1)));
  const entriesWindow = $derived(windowOf(entryRows, entriesRoom, offsetOf(`entries-${profile?.id ?? ''}`)));

  function typeDraft(key: EntryKey, field: keyof OverrideDraft, v: string): void {
    drafts = { ...drafts, [key]: { ...draftOf(key), [field]: v } };
  }
  async function setOverride(key: EntryKey): Promise<void> {
    if (profile === undefined) return;
    const d = draftOf(key);
    const unit = declarations.get(key)?.unit;
    const value = typedValue(d.value, unit);
    const total = typedValue(d.total, unit);
    const ok = await act({
      kind: 'profiles.override.set', profile: profile.id, key, note: d.note,
      ...(value === undefined ? {} : { value }),
      ...(total === undefined ? {} : { total }),
    });
    if (ok) drafts = { ...drafts, [key]: { value: '', total: '', note: '' } };
  }
  function clearOverride(key: EntryKey): void {
    if (profile !== undefined) void act({ kind: 'profiles.override.clear', profile: profile.id, key });
  }
  async function createPerson(name: string): Promise<void> {
    const n = name.trim();
    if (n === '') return;
    if (await act({ kind: 'profiles.person.create', name: n })) naming = false;
  }

  /** An entry's cells: value and spread as shown, the source's emphasis and text, its hover. */
  function entryShown(key: EntryKey) {
    const v = resolved[key];
    const decl = declarations.get(key);
    if (v === undefined) return undefined;
    const source = sourceOf(v, decl);
    const shown = v.value.known ? shownValue(v.value.value, v.total, decl?.unit) : { value: '', spread: '' };
    const src = v.source;
    const sourceText = src.kind === 'learned' ? text.profiles.learned(src.sessions.length, formatDay(src.learnedAt)) : src.kind === 'override' ? text.profiles.override : src.from;
    return { v, decl, row: sourceShown(source), shown, sourceText, sourceHover: src.kind === 'override' ? src.note : undefined };
  }

  // ---------------------------------------------------------------- learn

  const run = $derived(data.preview?.preview ?? null);
  const computing = $derived(run?.progress !== undefined);
  const stored = $derived(data.sessions?.sessions ?? []);
  /** The stored sessions the user left out of the next run (window-local, C73): every one is chosen at first. */
  let leftOut = $state<Record<string, true>>({});
  const isChosen = (ref: Parameters<typeof refKey>[0]): boolean => leftOut[refKey(ref)] !== true;
  function toggleChosen(ref: Parameters<typeof refKey>[0]): void {
    const k = refKey(ref);
    leftOut = leftOut[k] === true ? Object.fromEntries(Object.entries(leftOut).filter(([key]) => key !== k)) : { ...leftOut, [k]: true };
  }
  const hyperBase = $derived(run?.hyper ?? LEARN_HYPER_DEFAULTS);
  type HyperDraft = { ai?: string; human?: string; nu?: string };
  let hyperDraft = $state<HyperDraft>({});
  const hyperShown = $derived({
    ai: hyperDraft.ai ?? String(hyperBase.halfLifeAiDays),
    human: hyperDraft.human ?? String(hyperBase.halfLifeHumanDays),
    nu: hyperDraft.nu ?? String(hyperBase.nu),
  });
  const typedOr = (typed: string | undefined, base: number): number => (typed === undefined || typed.trim() === '' ? base : Number(typed.trim()));
  function fitEverything(): void {
    void act({
      kind: 'profiles.learn.preview',
      sessions: stored.filter((s) => isChosen(s.ref)).map((s) => s.ref),
      hyper: {
        halfLifeAiDays: typedOr(hyperDraft.ai, hyperBase.halfLifeAiDays),
        halfLifeHumanDays: typedOr(hyperDraft.human, hyperBase.halfLifeHumanDays),
        nu: typedOr(hyperDraft.nu, hyperBase.nu),
      },
    });
  }
  function saveAll(): void {
    if (run !== null) void act({ kind: 'profiles.learn.save', preview: run.fingerprint });
  }
  const chosenCount = $derived(stored.filter((s) => isChosen(s.ref)).length);

  let filter = $state<Filter>('new');
  const runCols = $derived(RUN[mode]);
  type SummaryLine = { kind: 'group'; type: ProfileType; count: number } | { kind: 'row'; row: SummaryRow };
  const summaryLines = $derived.by((): SummaryLine[] =>
    run === null || computing
      ? []
      : summaryGroups(run.summary, filter).flatMap((g): SummaryLine[] => [{ kind: 'group', type: g.type, count: g.rows.length }, ...g.rows.map((row): SummaryLine => ({ kind: 'row', row }))]),
  );
  /** The learn tab's lines above its panes: the inputs, the run, the totals (full: and a blank). */
  const learnTop = $derived(full ? 4 : 2);
  const paneRoom = $derived(Math.max(1, body - learnTop - 1));
  const summaryWindow = $derived(windowOf(summaryLines, paneRoom, offsetOf(`summary-${filter}`)));
  const choiceWindow = $derived(windowOf(stored, paneRoom, offsetOf('choice')));

  /** The profile whose drill-down is open (window-local); the selected entry in it. */
  let drillId = $state<ProfileId | null>(null);
  let drillKey = $state<EntryKey | null>(null);
  const drill = $derived(drillId === null || run === null || computing ? undefined : run.profiles[drillId]);
  const drillKeys = $derived(drill === undefined ? [] : [...new Set([...Object.keys(drill.previous), ...Object.keys(drill.next)])].sort());
  const drillSelected = $derived(drillKey !== null && drillKeys.includes(drillKey) ? drillKey : drillKeys[0]);
  const drillRoom = $derived(Math.max(2, paneRoom + 1 - 5));
  const drillValuesWindow = $derived(windowOf(drillKeys, Math.max(1, drillRoom - Math.min(drill?.perSession.length ?? 0, Math.floor(drillRoom / 2))), offsetOf(`drill-values-${drillId ?? ''}`)));
  const drillSessionsWindow = $derived(
    windowOf(drill?.perSession ?? [], Math.max(1, drillRoom - drillValuesWindow.shown.length - (drillValuesWindow.hidden > 0 ? 1 : 0)), offsetOf(`drill-sessions-${drillId ?? ''}`)),
  );
  function openDrill(r: SummaryRow): void {
    if (!full) return;
    drillId = r.profile;
    drillKey = r.largest.key;
  }
  const storedOf = (ref: Parameters<typeof refKey>[0]) => stored.find((s) => refKey(s.ref) === refKey(ref));

  /** A value as the run shows it: value ± spread in its unit, the old one amber when declared. */
  function sideOf(v: ProfileValue | undefined, key: EntryKey) {
    const decl = declarations.get(key);
    if (v === undefined) return undefined;
    const shown = v.value.known ? shownValue(v.value.value, v.total, decl?.unit) : undefined;
    return { shown, reason: v.value.known ? undefined : v.value.reason, unit: unitMark(decl?.unit), role: sourceShown(sourceOf(v, decl)).role };
  }

  // ---------------------------------------------------------------- session and stored

  const persons = $derived(personsOf(data.list));
  /** The slot whose person picker is open (window-local). */
  let pickerSlot = $state<number | null>(null);
  const sessionSlots = $derived(association === null ? [] : association.car.map((_, i) => i));
  const tyreRoles = $derived(association === null ? [] : Object.entries(association.tyre).map(([compound, id]) => ({ compound: Number(compound), id })));
  const carsRoom = $derived(Math.max(1, body - (full ? 4 + tyreRoles.length : 1)));
  const carsWindow = $derived(windowOf(sessionSlots, carsRoom, offsetOf('cars')));
  const overviewOf = (slot: number) => data.cars?.find((c) => c.id === carId(slot));
  const driverKindOf = (slot: number): string | undefined => openSpanOf(data.driver, carId(slot))?.kind;
  function setPerson(slot: number, profileId: ProfileId | null): void {
    pickerSlot = null;
    void act({ kind: 'profiles.association.set', feedId: link.feedId, role: { kind: 'humanDriver', car: carId(slot) }, profile: profileId });
  }

  let storedSel = $state<string | null>(null);
  let storedPicker = $state<number | null>(null);
  const storedShown = $derived(storedSel === null ? undefined : stored.find((s) => refKey(s.ref) === storedSel));
  const storedListWindow = $derived(windowOf(stored, Math.max(1, body - 1), offsetOf('stored')));
  const storedCarsWindow = $derived(
    windowOf(storedShown?.slots ?? [], Math.max(1, body - 3 - ((storedShown?.stale.length ?? 0) > 0 ? 1 : 0)), offsetOf(`stored-cars-${storedSel ?? ''}`)),
  );
  const isCorrected = (s: { corrections: { kind: string; car?: unknown }[] }, slot: number): boolean =>
    s.corrections.some((r) => r.kind === 'humanDriver' && r.car === carId(slot));
  function correctPerson(slot: number, profileId: ProfileId | null): void {
    const s = storedShown;
    storedPicker = null;
    if (s !== undefined) void act({ kind: 'profiles.association.correct', session: s.ref, role: { kind: 'humanDriver', car: carId(slot) }, profile: profileId });
  }
  function selectStored(key: string): void {
    if (!full) return;
    storedSel = storedSel === key ? null : key;
    storedPicker = null;
  }
</script>

<!-- `⋮ n`: the rest of a list that does not fit. -->
{#snippet moreLine(hidden: number)}{#if hidden > 0}<div class="line" style:color={role(faintRole)}>{LEAD}{text.more(hidden)}</div>{/if}{/snippet}

<!-- A shown value as `value ±spread unit` in the given widths. -->
{#snippet side(s: ReturnType<typeof sideOf>, w: { value: number; spread: number; unit: number })}{#if s === undefined || s.shown === undefined}<TextCell
      text=""
      reason={s?.reason ?? 'insufficientData'}
      width={w.value}
      align="right"
    />{' '.repeat(w.spread + w.unit)}{:else}<TextCell text={s.shown.value} width={w.value} align="right" /><TextCell
      text={s.shown.spread === '' ? '' : ` ${text.plusMinus}${s.shown.spread}`}
      width={w.spread}
    /><span style:color={role(dimRole)}><TextCell text={s.unit === '' ? '' : ` ${s.unit}`} width={w.unit} /></span>{/if}{/snippet}

<!-- A person cell: the profile's name; none named: `unassigned` (amber) where shown, else the none mark. -->
{#snippet person(id: ProfileId | null | undefined, showUnassigned: boolean, testid: string, onclick: (() => void) | undefined)}<span
    data-testid={testid}
    class:pick={onclick !== undefined}
    role="button"
    tabindex="0"
    onclick={onclick}
    onkeydown={onclick === undefined ? undefined : onEnter(onclick)}
    >{#if id !== null && id !== undefined}<TextCell text={nameOf(id)} width={CAR.person} />{:else if showUnassigned}<span style:color={role(unassignedRole)}
        ><TextCell text={text.unassigned} width={CAR.person} /></span
      >{:else}<span style:color={role(faintRole)}><TextCell text={text.none} width={CAR.person} /></span>{/if}</span
  >{/snippet}

<!-- The person picker: none, then the persons (`pick-<slot>-<id>`). -->
{#snippet picker(prefix: string, slot: number, onpick: (id: ProfileId | null) => void)}<span data-testid="{prefix}er-{slot}"
    ><button type="button" class="pw-button act" data-testid="{prefix}-{slot}-none" onclick={() => onpick(null)}>{text.association.noneChoice}</button
    >{#each persons as p (p.id)}{GAP}{GAP}<button type="button" class="pw-button act" data-testid="{prefix}-{slot}-{p.id}" onclick={() => onpick(p.id)}
        >{p.name}</button
      >{/each}</span
  >{/snippet}

<!-- The tab line: the profile types (with their counts), learn, session (while a session runs), stored. -->
<div class="line" role="tablist">{LEAD}{#each tabs as t, i (t)}{#if i > 0}{GAP}{GAP}{GAP}{/if}<button
      type="button"
      class="tab"
      class:on={view === t}
      role="tab"
      aria-selected={view === t}
      data-testid="tab-{t}"
      onclick={() => show(t)}>{text.tabs[t]}</button
    >{#if isType(t)}<span style:color={role(faintRole)}>{GAP}{typeCount(t)}</span>{/if}{/each}</div>
<!-- The status line: the bridge's last rejection in amber, the whole message on hover (C73); blank otherwise. -->
<div class="line">{LEAD}{#if rejection !== null}<span data-testid="rejection" title={rejection}
      ><TextCell text={text.rejected(rejection)} width={size.cols - LEAD.length} role={rejectedRole} /></span
    >{/if}</div>

{#if treeType !== null}
  <!-- profiles: the tree beside the shown profile's entries -->
  <div class="panes">
    <div class="pane" style:width="{TREE.width}ch" onwheel={onWheel(`tree-${treeType}`, tree.length, treeRoom)}>
      {#each treeWindow.shown as r (r.id)}
        <div
          class="line row"
          class:on={r.id === profile?.id}
          data-testid="tree-{r.id}"
          role="button"
          tabindex="0"
          onclick={() => selectProfile(r.id)}
          onkeydown={onEnter(() => selectProfile(r.id))}
        ><TextCell text={`${' '.repeat(1 + r.depth * 2)}${r.name}`} width={TREE.width - TREE.count} />{#if r.stale > 0}<span style:color={role(presentation.stale.role)}
              ><TextCell text={String(r.stale)} width={TREE.count} align="right" /></span
            >{/if}</div>
      {/each}
      {@render moreLine(treeWindow.hidden)}
      {#if treeType === 'driver'}
        <div class="line">{LEAD}{#if naming}<input
              type="text"
              spellcheck="false"
              class="pw-input fld"
              data-testid="person-name"
              title={text.profiles.personHover}
              style:width="{TREE.width - 2}ch"
              onchange={(e) => void createPerson(e.currentTarget.value)}
            />{:else}<button type="button" class="pw-button act" data-testid="person-new" title={text.profiles.personHover} onclick={() => (naming = true)}
              >{text.profiles.newPerson}</button
            >{/if}</div>
      {/if}
    </div>
    <div class="spacer" style:width="{PANE_GAP}ch"></div>
    <div class="pane" onwheel={onWheel(`entries-${profile?.id ?? ''}`, entryRows.length, entriesRoom)}>
      {#if profile !== undefined}
        <div class="line" data-testid="profile-head">{LEAD}<span style:color={role(plainRole)}>{profile.name}</span>{GAP}{GAP}<span style:color={role(dimRole)}
            >{profile.id}</span
          ></div>
        {#if full}<div class="line"> </div>{/if}
        <div class="line" style:color={role(faintRole)}>{GAP}{GAP}<TextCell text={text.profiles.head.entry} width={entryCols.key} />{GAP}<TextCell
            text={text.profiles.head.value}
            width={entryCols.value}
            align="right"
          />{GAP}{GAP}<TextCell text={text.profiles.head.spread} width={entryCols.spread} align="right" />{#if full}{GAP}{' '.repeat(entryCols.unit)}{GAP}<TextCell
              text={text.profiles.head.source}
              width={entryCols.source}
            />{/if}</div>
        {#each entriesWindow.shown as er (er.key)}
          {@const key = er.key}
          {@const e = entryShown(key)}
          {#if e !== undefined}
            <div
              class="line row"
              class:on={openKey === key}
              data-testid="entry-{key}"
              role="button"
              tabindex="0"
              onclick={() => toggleEntry(key)}
              onkeydown={onEnter(() => toggleEntry(key))}
            ><span style:color={role(dimRole)}>{openKey === key ? text.opened : ' '}</span>{GAP}<TextCell
                text={er.copy === undefined ? key : text.profiles.copy(formatRaceLength(er.copy.rl), er.copy.tau)}
                width={entryCols.key}
              />{GAP}<span
                data-testid="value-{key}"
                style:color={e.v.value.known ? role(e.row.role) : undefined}
                ><TextCell
                  text={e.shown.value}
                  reason={e.v.value.known ? undefined : e.v.value.reason}
                  width={entryCols.value}
                  align="right"
                /></span
              ><span style:color={role(dimRole)}>{e.row.mark ? text.override : ' '}</span>{GAP}<span
                data-testid="total-{key}"
                style:color={e.v.value.known ? role(e.row.role) : undefined}><TextCell text={e.shown.spread} width={entryCols.spread} align="right" /></span
              >{#if full}{GAP}<span style:color={role(dimRole)}><TextCell text={unitMark(e.decl?.unit)} width={entryCols.unit} /></span>{GAP}<span
                  data-testid="source-{key}"
                  style:color={role(dimRole)}
                  title={e.sourceHover}><TextCell text={e.sourceText} width={entryCols.source} /></span
                >{/if}{GAP}{#if e.v.stale}<span style:color={role(presentation.stale.role)}>{text.stale}</span>{/if}</div>
            {#if openBlock !== undefined && openBlock.key === key}
              <div data-testid="prov-{key}">
                {#each openBlock.lines as pairs, i (i)}
                  <div class="line">{GAP}{GAP}{GAP}{GAP}{#each pairs as item, j (j)}{#if j > 0}{GAP}{GAP}{GAP}{/if}<TextCell
                        text={item.label}
                        role={faintRole}
                      />{item.value}{/each}</div>
                {/each}
              </div>
              <div class="line">{GAP}{GAP}{GAP}{GAP}<span style:color={role(faintRole)}>{text.provenance.value}</span>{GAP}<input
                  type="text"
                  inputmode="decimal"
                  spellcheck="false"
                  class="pw-input fld"
                  data-testid="override-value-{key}"
                  style:width="8ch"
                  value={draftOf(key).value}
                  oninput={(ev) => typeDraft(key, 'value', ev.currentTarget.value)}
                  onchange={(ev) => typeDraft(key, 'value', ev.currentTarget.value)}
                />{GAP}{GAP}<span style:color={role(faintRole)}>{text.provenance.total}</span>{GAP}<input
                  type="text"
                  inputmode="decimal"
                  spellcheck="false"
                  class="pw-input fld"
                  data-testid="override-total-{key}"
                  style:width="7ch"
                  value={draftOf(key).total}
                  oninput={(ev) => typeDraft(key, 'total', ev.currentTarget.value)}
                  onchange={(ev) => typeDraft(key, 'total', ev.currentTarget.value)}
                />{GAP}{GAP}<span style:color={role(faintRole)}>{text.provenance.note}</span>{GAP}<input
                  type="text"
                  spellcheck="false"
                  class="pw-input fld note"
                  data-testid="override-note-{key}"
                  style:width="24ch"
                  value={draftOf(key).note}
                  oninput={(ev) => typeDraft(key, 'note', ev.currentTarget.value)}
                  onchange={(ev) => typeDraft(key, 'note', ev.currentTarget.value)}
                />{GAP}{GAP}<button
                  type="button"
                  class="pw-button act"
                  data-testid="override-set-{key}"
                  title={text.provenance.setHover}
                  onclick={() => void setOverride(key)}>{text.provenance.set}</button
                >{#if openBlock.value.source.kind === 'override'}{GAP}{GAP}<button
                    type="button"
                    class="pw-button act"
                    data-testid="override-clear-{key}"
                    title={text.provenance.clearHover}
                    onclick={() => clearOverride(key)}>{text.provenance.clear}</button
                  >{/if}</div>
            {/if}
          {/if}
        {/each}
        {@render moreLine(entriesWindow.hidden)}
      {/if}
    </div>
  </div>
{:else if view === 'learn'}
  <!-- learn: the run's inputs, the run, then the stored sessions beside the summary or a profile's drill-down -->
  <div class="line">{LEAD}<span style:color={role(faintRole)}>{text.learn.sessions}</span>{GAP}<span data-testid="learn-sessions"
      >{run === null ? chosenCount : run.sessions.used.length}/{stored.length}</span
    >{GAP}{GAP}{GAP}<span data-testid="learn-fresh">{#if run !== null}{text.learn.fresh(run.sessions.fresh.length)}{/if}</span>{#if full}{GAP}{GAP}{GAP}{GAP}<span
        style:color={role(faintRole)}>{text.learn.halfLife}</span
      >{GAP}{text.learn.ai}{GAP}<input
        type="text"
        inputmode="numeric"
        spellcheck="false"
        class="pw-input fld"
        data-testid="hyper-ai"
        style:width="{HYPER_FIELD}ch"
        value={hyperShown.ai}
        oninput={(e) => (hyperDraft = { ...hyperDraft, ai: e.currentTarget.value })}
        onchange={(e) => (hyperDraft = { ...hyperDraft, ai: e.currentTarget.value })}
      />{GAP}{text.learn.days}{GAP}{GAP}{text.learn.human}{GAP}<input
        type="text"
        inputmode="numeric"
        spellcheck="false"
        class="pw-input fld"
        data-testid="hyper-human"
        style:width="{HYPER_FIELD}ch"
        value={hyperShown.human}
        oninput={(e) => (hyperDraft = { ...hyperDraft, human: e.currentTarget.value })}
        onchange={(e) => (hyperDraft = { ...hyperDraft, human: e.currentTarget.value })}
      />{GAP}{text.learn.days}{GAP}{GAP}{GAP}<span style:color={role(faintRole)}>{text.learn.nu}</span>{GAP}<input
        type="text"
        inputmode="numeric"
        spellcheck="false"
        class="pw-input fld"
        data-testid="hyper-nu"
        style:width="{HYPER_FIELD}ch"
        value={hyperShown.nu}
        oninput={(e) => (hyperDraft = { ...hyperDraft, nu: e.currentTarget.value })}
        onchange={(e) => (hyperDraft = { ...hyperDraft, nu: e.currentTarget.value })}
      />{/if}{GAP}{GAP}{GAP}{GAP}<button type="button" class="pw-button act" data-testid="learn-run" title={text.learn.fitHover} onclick={fitEverything}
      >{text.learn.fit}</button
    >{#if !full && run !== null && !computing}{GAP}{GAP}<button
        type="button"
        class="pw-button act"
        data-testid="learn-save"
        title={text.learn.saveHover}
        onclick={saveAll}>{text.learn.save}</button
      >{/if}</div>
  {#if run !== null && run.progress !== undefined}
    {@const p = run.progress}
    <div class="line" data-testid="learn-progress">{LEAD}<span style:color={role(faintRole)}>{text.learn.run}</span>{#if p.toRebuild > 0}{GAP}<span
          style:color={role(faintRole)}>{text.learn.rebuild}</span
        >{GAP}{text.learn.progress(p.rebuilt, p.toRebuild)}{GAP}{GAP}{/if}{GAP}<span style:color={role(faintRole)}>{text.learn.measure}</span>{GAP}{text.learn.progress(
        p.measured,
        p.toMeasure,
      )}{GAP}{GAP}{GAP}<span style:color={role(faintRole)}>{text.learn.estimate}</span>{GAP}{text.learn.progress(p.estimated, p.toEstimate)}</div>
  {:else}
    <div class="line">{LEAD}{#if full && run !== null}<span style:color={role(faintRole)}>{text.learn.run}</span>{GAP}{text.learn.ranAt(
          formatDay(run.ranAt),
          formatSessionClock(run.durationMs),
        )}{GAP}{GAP}{GAP}{GAP}{/if}{#if run !== null}<span style:color={role(faintRole)}>{text.learn.show}</span>{#each FILTERS as f (f)}{GAP}{GAP}<button
            type="button"
            class="tab"
            class:on={filter === f}
            role="tab"
            aria-selected={filter === f}
            data-testid="filter-{f}"
            onclick={() => (filter = f)}>{text.learn.filters[f]}</button
          >{/each}{#if full}{GAP}{GAP}{GAP}{GAP}<button
            type="button"
            class="pw-button act"
            data-testid="learn-save"
            title={text.learn.saveHover}
            onclick={saveAll}>{text.learn.save}</button
          >{/if}{/if}</div>
  {/if}
  {#if full}
    <div class="line" style:color={role(dimRole)}>{LEAD}{#if run !== null && !computing}{totalsText(run.summary)}{/if}</div>
    <div class="line"> </div>
  {/if}
  <div class="panes">
    {#if full}
      <div class="pane" style:width="{RUN.sessions}ch" onwheel={onWheel('choice', stored.length, paneRoom)}>
        <div class="line" style:color={role(faintRole)}>{LEAD}{' '.repeat(SESSION_ROW.toggle)}{GAP}{text.learn.head.sessions}</div>
        {#each choiceWindow.shown as s (refKey(s.ref))}
          {@const l = sessionLabel(s)}
          <div class="line" data-testid="learn-session-{s.ref.sessionUid}">{LEAD}<button
              type="button"
              class="pw-button act"
              data-testid="learn-choose-{s.ref.sessionUid}"
              onclick={() => toggleChosen(s.ref)}>{isChosen(s.ref) ? text.chosen : text.leftOut}</button
            >{GAP}<span style:color={isChosen(s.ref) ? undefined : role(dimRole)}
              ><TextCell text={l.day} width={SESSION_ROW.day} />{GAP}<TextCell text={l.kind} width={SESSION_ROW.kind} />{GAP}<TextCell
                text={l.track}
                width={SESSION_ROW.track}
              /></span
            ></div>
        {/each}
        {@render moreLine(choiceWindow.hidden)}
      </div>
    {/if}
    {#if full}<div class="spacer" style:width="{PANE_GAP}ch"></div>{/if}
    <div class="pane">
      {#if drill !== undefined && drillId !== null}
        <!-- a profile's drill-down (learning-preview.html): old → new per entry, per session the selected entry's own value -->
        <div data-testid="drill">
          <div class="line" data-testid="drill-head">{LEAD}<button type="button" class="pw-button act" data-testid="drill-back" onclick={() => (drillId = null)}
              >{text.learn.back}</button
            >{GAP}{GAP}<span style:color={role(plainRole)}>{nameOf(drillId)}</span>{GAP}{GAP}<span style:color={role(dimRole)}>{drillId}</span></div>
          <div class="line"> </div>
          <div class="line" style:color={role(faintRole)}>{GAP}{GAP}<TextCell text={text.learn.values} width={DRILL.key} />{GAP}<TextCell
              text={text.learn.head.old}
              width={DRILL.value + DRILL.spread + DRILL.unit}
            />{GAP}{GAP}{GAP}<TextCell text={text.learn.head.next} width={DRILL.value + DRILL.spread + DRILL.unit} /></div>
          <div role="listbox">
          {#each drillValuesWindow.shown as key (key)}
            {@const old = sideOf(drill.previous[key], key)}
            {@const next = sideOf(drill.next[key], key)}
            <div
              class="line row"
              class:on={drillSelected === key}
              data-testid="drill-value-{key}"
              role="option"
              tabindex="0"
              aria-selected={drillSelected === key}
              onclick={() => (drillKey = key)}
              onkeydown={onEnter(() => (drillKey = key))}
            ><span style:color={role(dimRole)}>{drillSelected === key ? text.selected : ' '}</span>{GAP}<TextCell text={key} width={DRILL.key} />{GAP}<span
                data-testid="drill-old-{key}"
                style:color={old === undefined ? undefined : role(old.role)}>{@render side(old, DRILL)}</span
              ><span style:color={role(dimRole)}>{GAP}{text.arrow}{GAP}</span><span style:color={role(plainRole)}>{@render side(next, DRILL)}</span></div>
          {/each}
          </div>
          {@render moreLine(drillValuesWindow.hidden)}
          <div class="line"> </div>
          <div class="line" style:color={role(faintRole)}>{LEAD}{' '.repeat(SESSION_ROW.toggle)}{GAP}<TextCell
              text={text.learn.head.sessions}
              width={SESSION_ROW.day + SESSION_ROW.kind + SESSION_ROW.track + 2}
            />{GAP}<TextCell text={text.learn.own} width={DRILL.own} align="right" /></div>
          {#each drillSessionsWindow.shown as ps (refKey(ps.session))}
            {@const s = storedOf(ps.session)}
            {@const l = s === undefined ? { day: '', kind: '', track: ps.session.sessionUid } : sessionLabel(s)}
            {@const own = drillSelected === undefined ? undefined : ps.own[drillSelected]}
            {@const ownShown = own === undefined || own === null ? undefined : shownValue(own, 0, declarations.get(drillSelected ?? '')?.unit).value}
            <div class="line" data-testid="drill-session-{ps.session.sessionUid}">{LEAD}{#if ps.skipped === undefined || ps.skipped === 'excluded'}<button
                  type="button"
                  class="pw-button act"
                  data-testid="drill-toggle-{ps.session.sessionUid}"
                  title={ps.skipped === 'excluded' ? text.learn.includeHover : text.learn.excludeHover}
                  onclick={() =>
                    void act({ kind: ps.skipped === 'excluded' ? 'profiles.include' : 'profiles.exclude', profile: drillId ?? '', session: ps.session })}
                  >{ps.skipped === 'excluded' ? text.leftOut : text.chosen}</button
                >{:else}<span style:color={role(faintRole)}>{` ${text.none} `}</span>{/if}{GAP}<span
                style:color={ps.skipped === undefined ? undefined : role(dimRole)}
                ><TextCell text={l.day} width={SESSION_ROW.day} />{GAP}<TextCell text={l.kind} width={SESSION_ROW.kind} />{GAP}<TextCell
                  text={l.track}
                  width={SESSION_ROW.track}
                />{GAP}<TextCell text={ownShown ?? ''} width={DRILL.own} align="right" /></span
              >{#if ps.skipped !== undefined}{GAP}{GAP}<span style:color={role(ps.skipped === 'excluded' ? dimRole : faintRole)}
                  >{text.learn.skipped[ps.skipped]}</span
                >{/if}</div>
          {/each}
          {@render moreLine(drillSessionsWindow.hidden)}
        </div>
      {:else if run !== null && !computing}
        <!-- the summary: per type the profiles that moved, the largest move first -->
        <div onwheel={onWheel(`summary-${filter}`, summaryLines.length, paneRoom)}>
          <div class="line" style:color={role(faintRole)}>{LEAD}<TextCell text={text.learn.head.profile} width={runCols.profile} />{GAP}<TextCell
              text={text.learn.head.n}
              width={runCols.n}
              align="right"
            />{GAP}<TextCell text={text.learn.head.key} width={runCols.key} />{#if full}{GAP}<TextCell
                text={text.learn.head.old}
                width={runCols.value + runCols.spread + runCols.unit}
              />{GAP}{GAP}{GAP}<TextCell text={text.learn.head.next} width={runCols.value + runCols.spread + runCols.unit} />{/if}{GAP}<TextCell
              text={text.learn.head.dSigma}
              width={runCols.dSigma}
              align="right"
            /></div>
          {#each summaryWindow.shown as l (l.kind === 'group' ? `group-${l.type}` : l.row.profile)}
            {#if l.kind === 'group'}
              <div class="line" style:color={role(faintRole)}>{LEAD}{text.learn.groups[l.type]}{GAP}{GAP}{l.count}</div>
            {:else}
              {@const r = l.row}
              <div
                class="line row"
                data-testid="run-row-{r.profile}"
                role="button"
                tabindex="0"
                onclick={() => openDrill(r)}
                onkeydown={onEnter(() => openDrill(r))}
              >{LEAD}<TextCell text={nameOf(r.profile)} width={runCols.profile} />{GAP}<span style:color={role(dimRole)}
                  ><TextCell text={String(r.moved)} width={runCols.n} align="right" /></span
                >{GAP}<TextCell text={r.largest.key} width={runCols.key} />{#if full}{@const old = sideOf(r.largest.previous, r.largest.key)}{GAP}<span
                    data-testid="run-old-{r.profile}"
                    style:color={old === undefined ? undefined : role(old.role)}>{@render side(old, runCols)}</span
                  ><span style:color={role(dimRole)}>{GAP}{text.arrow}{GAP}</span><span style:color={role(plainRole)}
                    >{@render side(sideOf(r.largest.next, r.largest.key), runCols)}</span
                  >{/if}{GAP}<TextCell text={dSigmaText(r.largest.dSigma)} width={runCols.dSigma} align="right" />{GAP}{GAP}{#if r.fresh}<span
                    style:color={role(dimRole)}>{text.learn.freshMark}</span
                  >{/if}{#if r.fresh && r.stale}{GAP}{/if}{#if r.stale}<span style:color={role(presentation.stale.role)}>{text.stale}</span>{/if}</div>
            {/if}
          {/each}
          {@render moreLine(summaryWindow.hidden)}
        </div>
      {/if}
    </div>
  </div>
{:else if view === 'session' && association !== null}
  <!-- session: the running session's association -->
  {#if full}
    <div class="line" style:color={role(faintRole)}>{LEAD}<TextCell text={text.association.head.role} width={CAR.role} />{GAP}{text.association.head.profile}</div>
    <div class="line" data-testid="role-track">{LEAD}<span style:color={role(dimRole)}><TextCell text={text.association.track} width={CAR.role} /></span
      >{GAP}{nameOf(association.track)}</div>
    {#each tyreRoles as t (t.compound)}
      <div class="line" data-testid="role-tyre-{t.compound}">{LEAD}<span style:color={role(dimRole)}
          ><TextCell text={text.association.tyre(t.compound)} width={CAR.role} /></span
        >{GAP}{nameOf(t.id)}</div>
    {/each}
    <div class="line"> </div>
  {/if}
  <div onwheel={onWheel('cars', sessionSlots.length, carsRoom)}>
    <div class="line" style:color={role(faintRole)}>{LEAD}<TextCell text={text.association.head.n} width={CAR.n} align="right" />{GAP}<TextCell
        text={text.association.head.team}
        width={CAR.team}
      />{#if full}{GAP}<TextCell text={text.association.head.car} width={CAR.car} />{/if}{GAP}<TextCell
        text={text.association.head.ai}
        width={CAR.ai}
      />{GAP}<TextCell text={text.association.head.person} width={CAR.person} />{GAP}<TextCell text={text.association.head.now} width={CAR.now} /></div>
    {#each carsWindow.shown as slot (slot)}
      {@const o = overviewOf(slot)}
      {@const kind = driverKindOf(slot)}
      {@const ai = association.aiDriver[slot] ?? null}
      <div class="line" class:me={carId(slot) === link.primary} data-testid="car-{slot}" style:color={carId(slot) === link.primary ? role(ownRole) : undefined}
        >{LEAD}<TextCell text={o === undefined ? '' : String(o.identity.raceNumber)} width={CAR.n} align="right" />{GAP}<TextCell
          text={o === undefined ? '' : teamName(o.identity.teamId)}
          width={CAR.team}
        />{#if full}{GAP}<TextCell text={nameOf(association.car[slot])} width={CAR.car} />{/if}{GAP}{#if ai === null}<span style:color={role(faintRole)}
            ><TextCell text={text.none} width={CAR.ai} /></span
          >{:else}<TextCell text={nameOf(ai)} width={CAR.ai} />{/if}{GAP}{@render person(association.humanDriver[slot], unassignedShown(kind), `person-${slot}`, () =>
          (pickerSlot = pickerSlot === slot ? null : slot))}{GAP}{#if pickerSlot === slot}{@render picker('pick', slot, (id) => setPerson(slot, id))}{:else}<span
            data-testid="now-{slot}"
            style:color={role(dimRole)}>{kind === undefined ? '' : text.association.now[kind === 'human' ? 'human' : 'ai']}</span
          >{/if}</div>
    {/each}
    {@render moreLine(carsWindow.hidden)}
  </div>
{:else if view === 'stored'}
  <!-- stored: every stored session beside a stored session's final association -->
  <div class="panes">
    <div class="pane" style:width="{STORED.width}ch" onwheel={onWheel('stored', stored.length, body - 1)}>
      <div class="line" style:color={role(faintRole)}>{LEAD}<TextCell text={text.association.head.session} width={STORED.session} />{GAP}<TextCell
          text={text.association.head.unassigned}
          width={STORED.unassigned}
          align="right"
        /></div>
      {#each storedListWindow.shown as s (refKey(s.ref))}
        {@const l = sessionLabel(s)}
        <div
          class="line row"
          class:on={storedSel === refKey(s.ref)}
          data-testid="stored-row-{s.ref.sessionUid}"
          role="button"
          tabindex="0"
          onclick={() => selectStored(refKey(s.ref))}
          onkeydown={onEnter(() => selectStored(refKey(s.ref)))}
        >{LEAD}<TextCell text={`${l.day} ${l.kind.padEnd(SESSION_ROW.kind)} ${l.track}`} width={STORED.session} />{GAP}{#if s.unassigned > 0}<span
              style:color={role(unassignedRole)}><TextCell text={String(s.unassigned)} width={STORED.unassigned} align="right" /></span
            >{:else}{' '.repeat(STORED.unassigned)}{/if}{GAP}{#if s.corrections.length > 0}<span style:color={role(dimRole)}>{text.corrected}</span
            >{:else if s.open}<span style:color={role(faintRole)}>{text.open}</span>{/if}</div>
      {/each}
      {@render moreLine(storedListWindow.hidden)}
    </div>
    {#if full && storedShown !== undefined}
      {@const s = storedShown}
      {@const l = sessionLabel(s)}
      <div class="spacer" style:width="{PANE_GAP}ch"></div>
      <div class="pane">
        <div class="line" data-testid="stored-head">{LEAD}<span style:color={role(plainRole)}>{l.kind} {l.day} {formatTrack(s.trackId)}</span>{GAP}{GAP}{GAP}<span
            style:color={role(faintRole)}>{text.association.session}</span
          >{GAP}<span style:color={role(dimRole)}>{s.ref.sessionUid}</span>{GAP}{GAP}{GAP}<span style:color={role(faintRole)}>{text.association.weekend}</span
          >{GAP}<span style:color={role(dimRole)}>{s.ref.weekendId}</span></div>
        <div class="line">{LEAD}<span data-testid="stored-role-track"><span style:color={role(dimRole)}>{text.association.track}</span>{GAP}{nameOf(s.association.track)}</span
          >{GAP}{GAP}{GAP}<span style:color={role(dimRole)}>{text.association.tyres}</span>{#each Object.values(s.association.tyre) as id (id)}{GAP}{nameOf(id)}{/each}</div>
        <div onwheel={onWheel(`stored-cars-${storedSel ?? ''}`, s.slots.length, body - 3)}>
          <div class="line" style:color={role(faintRole)}>{LEAD}<TextCell text={text.association.head.n} width={CAR.n} align="right" />{GAP}<TextCell
              text={text.association.head.team}
              width={CAR.team}
            />{GAP}<TextCell text={text.association.head.car} width={CAR.car} />{GAP}<TextCell text={text.association.head.ai} width={CAR.ai} />{GAP}<TextCell
              text={text.association.head.person}
              width={CAR.person}
            />{GAP}<TextCell text={text.association.head.human} width={CAR.laps} align="right" />{GAP}<TextCell
              text={text.association.head.aiLaps}
              width={CAR.laps}
              align="right"
            /></div>
          {#each storedCarsWindow.shown as slot (slot.carId)}
            {@const i = Number(slot.carId)}
            {@const ai = s.association.aiDriver[i] ?? null}
            <div class="line" data-testid="stored-car-{i}">{LEAD}<TextCell text={String(slot.raceNumber)} width={CAR.n} align="right" />{GAP}<TextCell
                text={teamName(slot.teamId)}
                width={CAR.team}
              />{GAP}<TextCell text={nameOf(s.association.car[i])} width={CAR.car} />{GAP}{#if ai === null}<span style:color={role(faintRole)}
                  ><TextCell text={text.none} width={CAR.ai} /></span
                >{:else}<TextCell text={nameOf(ai)} width={CAR.ai} />{/if}{GAP}{@render person(s.association.humanDriver[i], slot.humanLaps > 0, `stored-person-${i}`, () =>
                (storedPicker = storedPicker === i ? null : i))}{GAP}{#if storedPicker === i}{@render picker('stored-pick', i, (id) => correctPerson(i, id))}{:else}<span
                  style:color={role(dimRole)}
                  ><TextCell text={String(slot.humanLaps)} width={CAR.laps} align="right" />{GAP}<TextCell
                    text={String(slot.aiLaps)}
                    width={CAR.laps}
                    align="right"
                  /></span
                >{#if isCorrected(s, i)}{GAP}<span style:color={role(plainRole)}>{text.association.corrected}</span>{/if}{/if}</div>
          {/each}
          {@render moreLine(storedCarsWindow.hidden)}
        </div>
        {#if s.stale.length > 0}
          <div class="line" data-testid="stored-stale">{LEAD}<span style:color={role(faintRole)}>{text.association.stale}</span>{#each s.stale as st (st.profile)}{GAP}{nameOf(
                st.profile,
              )}{GAP}<span style:color={role(presentation.stale.role)}>{st.count}</span>{GAP}{GAP}{/each}</div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .line {
    white-space: pre;
  }
  .panes {
    display: flex;
    align-items: flex-start;
  }
  .pane,
  .spacer {
    flex: none;
    min-width: 0;
  }
  .row,
  .pick {
    cursor: pointer;
  }
  .row.on {
    background: var(--pw-bgBand);
  }
  .me {
    font-weight: var(--pw-weight-bold);
  }
  .tab {
    color: var(--pw-textDim);
  }
  .tab.on {
    color: var(--pw-text);
    box-shadow: inset 0 -2px 0 var(--pw-text);
  }
  .act {
    color: var(--pw-textDim);
  }
  .line :global(button),
  .fld {
    vertical-align: top;
  }
  /* One character cell tall, as the plan board's fields. */
  .fld {
    height: calc(var(--pw-line) * 1em);
    min-height: 0;
    text-align: right;
  }
  .fld.note {
    text-align: left;
  }
</style>
