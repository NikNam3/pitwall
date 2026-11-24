// Declaration of the garage display (race-model Plan 2 Task M9; design §9, §15; mockups docs/design/race-model/,
// round 1 answers Q1–Q5 = A, round 2 `learning-run.html`): the profiles (one sub-tab per profile type: the profile tree,
// a profile's entries with value ± total spread, source, stale, an entry's provenance and its override), the learning run
// (sessions, the pipeline's hyperparameters, the summary per type, a profile's drill-down, one save all), the running
// session's association (`session`, only while a session runs) and the stored sessions' associations with their
// correction (`stored`). Every edit is one `profiles.*` uiAction (C62a, C62c, C73, C74); it computes nothing (C65).
// Written by the test phase from the plan's Task M9 interfaces (data, options, sizes, actions), so the fixtures typecheck.
import { PROFILE_TYPES } from '@pitwall/domain';
import { declareWidget, optional, topic } from '../../kit/define-widget.ts';
import { choiceOption } from '../../kit/options.ts';

/** The panel's tabs (plan Task M9): the profiles (by type), the learning run, the running session's association, the stored sessions. */
export const TABS = ['profiles', 'learn', 'session', 'stored'] as const;

export const widget = declareWidget({
  name: 'garage',
  title: 'Garage',
  data: {
    // Every profile: id, type, name, who created it, its stale count (the tree, every profile name the panel shows).
    list: topic('profiles.list'),
    // Every profile's resolved values (override, else learned, else declared) and every declared entry.
    values: topic('profiles.values'),
    // The learning run's preview (`{ preview: null }` without one); absent until the bridge publishes it.
    preview: optional(topic('profiles.preview')),
    // Every stored session with its final association (requested of the supervisor: see fixtures.ts `ProfilesSessions`).
    sessions: optional(topic('profiles.sessions')),
    // The running session's association (feed-scoped); absent without a session.
    association: optional(topic('profiles.association')),
    // The running session's cars: race number and team per slot.
    cars: optional(topic('cars.overview')),
    // Who drives each car now (the `car-driver` sub-machine's open spans): the session tab's NOW column (C66).
    driver: optional(topic('situation.carDriver')),
  },
  options: {
    tab: choiceOption(TABS, 'profiles', 'Tab'),
    type: choiceOption(PROFILE_TYPES, 'driver', 'Profile type'),
  },
  // Mockups: full 134×31 (the profile browser's 22-cell tree beside its 110-cell entry table; the session tab's 31 lines);
  // compact 74×12 (the narrowest drawn tab, the session tab's width).
  sizes: { compact: { minCols: 74, minRows: 12 }, full: { minCols: 134, minRows: 31 } },
  actions: [
    'profiles.person.create',
    'profiles.override.set',
    'profiles.override.clear',
    'profiles.exclude',
    'profiles.include',
    'profiles.learn.preview',
    'profiles.learn.save',
    'profiles.association.set',
    'profiles.association.correct',
  ],
});
