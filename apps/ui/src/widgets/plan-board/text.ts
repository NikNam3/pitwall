// Wording of the plan board (mockup docs/design/2026-11-16-sp4.3d/plan-board.html, gen.mjs `TEXT.board`); text shared
// with the kit lives in kit/text.ts. No sentence in the panel; hovers may be phrases.
import type { McRow, RaceLength, Slot, Weather } from '@pitwall/domain';

/** Column headers: the slot column has none, `START` (the planning round), `STOPS`, `E[POS]`, `ΔPOS`, `ΔTIME`. */
export const headers = { start: 'START', stops: 'STOPS', ePos: 'E[POS]', dPos: 'ΔPOS', dTime: 'ΔTIME' } as const;
/** The DP part's rule: ` ─ DP ───…` filling `width` cells. */
export const dpRule = (width: number): string => ` ─ DP ${'─'.repeat(Math.max(0, width - 6))}`;
/** The STOPS cell of a plan with no stop. */
export const noStop = 'no stop';
/** Between two stops. */
export const stopJoin = ' · ';
/** The active plan's mark after its slot (`A●`). */
export const active = '●';
/** A DP line's action, and the text of a DP line equal to a slot. */
export const toSlot = '→ slot';
export const sameAs = (slot: Slot): string => `= ${slot}`;
export const sameAsHover = 'the same plan as this slot';
/** The selected slot's actions. */
export const activate = 'activate';
export const edit = 'edit';
export const remove = '×';
/** The editor's words. */
export const lapPrefix = 'L';
export const arrow = '→';
export const dropStop = '×';
export const addStop = '+ stop';
export const saveTo = (slot: Slot): string => `save to ${slot}`;
export const saveAs = (slot: Slot): string => `save as ${slot}`;
export const cancel = 'cancel';
/** Hovers of the buttons: the uiAction they send. */
export const hover = { save: 'plan.save', activate: 'plan.activate', remove: 'plan.remove' } as const;
/** SP4.3d2 Task 12, the planning round (mockup plan-board.html "Planning round"): the race inputs line's labels. */
export const inputs = { grid: 'GRID', laps: 'LAPS', length: 'LENGTH', sets: 'SETS', rain: 'RAIN', n: 'N' } as const;
/**
 * Race model Plan 2, U1 (contract change 10, R73; mockup plan-board.html "Planning round: the race-length setting"): the
 * race-length select's options, its mark while the round has none, and the board's line in place of the plan meanwhile.
 */
export const raceLength = {
  veryShort: 'very short',
  short: 'short',
  medium: 'medium',
  mediumLong: 'medium long',
  long: 'long',
  full: 'full',
} as const satisfies Record<RaceLength, string>;
export const notSet = 'not set';
export const noPlan = `no plan · ${inputs.length}`;
/** SP4.3e Task 7c-2: the sets field's options (the race's tyre sets carried from the qualifying, or a fresh allocation). */
export const sets = { carried: 'carried', fresh: 'fresh' } as const;
/** A prefilled slot's hover, and its button (`accept` keeps the prefill as the slot's plan). */
export const prefillHover = 'prefilled from the DP: accept to keep it';
export const accept = 'accept';
/**
 * SP4.3f Task 10 (the user's layout of 2026-11-18): the inputs line's last button, which opens the shell's name prompt;
 * once the round is saved, `saved · <name>` in its place (the same button).
 */
export const save = 'save';
export const saved = (name: string): string => `saved · ${name}`;
/** The planning job runs (the computing mark on the inputs line). */
export const computing = '…';
export const computingHover = 'planning job running';
/** Hovers of the planning round's controls: the command they invoke (C72). */
export const commandHover = {
  laps: 'plans.race.set',
  save: 'plans.prepare.save',
  accept: 'plans.prepare.accept',
  activate: 'plans.prepare.activate',
  remove: 'plans.prepare.remove',
  raceAccept: 'plan.accept',
  saveRound: 'plans.save.pick',
} as const;
/**
 * SP4.3f Task 7, the race's conditions (mockup plan-board-conditions.html, gen.mjs `CT`): the RAIN button's mark, the
 * source label (`imported · Q 17 Nov` while no row is overridden, `edited` once one is), the editor's header and buttons,
 * an overridden row's mark, the weather names.
 */
export const conditions = {
  more: '▸',
  imported: (day: string): string => `imported · Q ${day}`,
  edited: 'edited',
  head: { at: '+MIN', weather: 'WEATHER', rain: 'RAIN' },
  reset: 'reset',
  done: 'done',
  add: '+ row',
  percent: '%',
  weather: { clear: 'clear', lightCloud: 'light cloud', overcast: 'overcast', lightRain: 'light rain', heavyRain: 'heavy rain', storm: 'storm' },
} as const satisfies { weather: Record<Weather, string> } & Record<string, unknown>;
/** A rejection without the bridge's message. */
export const rejectedNoReason = 'rejected';
export const rejected = (message: string): string => `rejected: ${message}`;
/** Why a slot can no longer be followed as saved (hover). */
export const infeasible: Record<NonNullable<McRow['infeasible']>, string> = {
  stopLapPassed: 'its stop lap has passed: followed as far as it can be (box this lap)',
  noSetLeft: 'no set of that compound left',
  startCompound: 'its start compound is not the one the car starts on',
};
