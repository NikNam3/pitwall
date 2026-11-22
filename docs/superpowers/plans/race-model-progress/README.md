# Race model progress page

The page https://claude.ai/artifact/H5iz81n2ouULq46pdFBVKt (slug `823b1156-071c-4fce-9c4f-fa43ef107c67`) shows one bar per plan of the race model sub-project and each plan's ready marker (the moment the next plan can be written). It renders `progress.json`; `index.html` never changes per update.

**Update after every task state change** (the supervisor, Plan 1 "How this plan runs" step 6):

1. Edit `progress.json`: the task's `state` (`todo` → `test` → `implement` → `review` → `merged`), `updated` (ISO time); when a plan is written, its `status` `written` and `doc`; when a ready set is all merged, `ready.reachedAt`; when a plan is done, nothing else (the page computes it).
2. Commit on main (docs only; `pnpm vitest run test/docs/agent-docs.test.ts`).
3. `get_artifact` on the slug for the live `base_version`, then `publish_files` with slug, `base_version` and both files (`index.html`, `progress.json`) from this folder.

Plan 2 and Plan 3 rows list the tasks of the dependency graph (https://claude.ai/artifact/9YB2aeARC9AJL9LpPHWQMT); a plan that splits or adds tasks edits its row when it is written.
