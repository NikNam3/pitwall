# Task NN: <name>

## Goal

<One or two sentences: what exists afterwards that does not exist now.>

## Scope

`PITWALL_WORKER_SCOPE=<folder>:<folder>`

Everything outside these repo-relative folders is read-only.

Optional: `PITWALL_WORKER_UNIT=<unit>` for a task that builds one analysis or display. It additionally grants the unit's folders and topic files (ADR 0011).

## Contract clauses touched

<The clauses of `docs/architecture.md` this task implements or must respect, e.g. C13, C26, C44.>

## Interfaces

- Consumes: <modules, types and files this task depends on, copied from the plan>
- Produces: <modules, types and files other tasks will depend on, copied from the plan>
- Readers of every changed output: <for each changed topic, analysis output, event kind or type: every reader found by grep (direct and through other analyses' outputs), and what each one expects after the change>

## Tests to pass

```
pnpm vitest run <path>
```

## Phase

- `test`: write and commit failing tests only; no implementation code.
  Write no test whose only content is a fixed list or number that a generic test already covers: no registered-id lists, no estimator or config version pins, no per-unit copy of the catalogue or registry completeness checks, no pinned output hashes beyond the determinism tests. Check a test world's premises while writing it; do not commit premise tests.
- `implement`: make the committed tests pass; tests are read-only.

This brief is for phase: `<test|implement>`.

## Done when

The task's own test files (listed in this brief), typecheck, lint and depcruise are green, and the commit is made; the supervisor runs the related tests (`vitest related`) before the merge (C88).

## Report

### Summary

<What was done, files, commit SHAs.>

### Tests

<Command plus pass/fail counts.>

### Contract gaps

<For each: what the task needs and which clause blocks it (C0). Write "none" if there are none. A gap stops the task and the sub-project.>

### Requested changes to supervisor-owned files

<For each: file, exact change, why. Write "none" if there are none.>

### Open questions

<Anything that needs the human or the supervisor. Write "none" if there are none.>
