// Race model Plan 2 P1 (R0; C90; review C3, G1, I1): the rules version covers the log path only, so every module the
// walk reaches imports the domain by subpath (`@pitwall/domain/records`, …), never its index, which would pull all of
// `domain` (profiles.ts, forecast.ts) into the walk. The depcruise rule `log-path-imports-domain-by-subpath` keeps it:
// a walk file importing `@pitwall/domain`'s index fails depcruise; a file outside the walk may. Probes go into a scratch
// copy of the tree in a temp dir, never into the worktree (C84), as the rules-version tests do.
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const RULE = 'log-path-imports-domain-by-subpath';

/** What the scratch copy holds: the root configs, every package and the bridge's source. */
const COPIED = ['package.json', 'pnpm-workspace.yaml', 'tsconfig.json', 'tsconfig.base.json', '.dependency-cruiser.cjs', 'packages', 'apps/bridge/package.json', 'apps/bridge/node_modules', 'apps/bridge/src'];
const WORKSPACE_LINK = /^(packages\/[^/]+|apps\/bridge)\/node_modules(\/@pitwall(\/[^/]+)?)?$/;
const copied = (src: string): boolean => {
  const rel = relative(REPO, src).split(sep).join('/');
  if (rel.split('/').includes('node_modules')) return WORKSPACE_LINK.test(rel);
  return !rel.split('/').some((part) => part.startsWith('.vite') || part === '.stryker-tmp' || part === 'reports');
};

function scratchTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'log-path-subpath-'));
  for (const path of COPIED) cpSync(join(REPO, path), join(root, path), { recursive: true, verbatimSymlinks: true, filter: copied });
  mkdirSync(join(root, 'node_modules'));
  return root;
}

/** depcruise over the scratch tree's packages and bridge source, with the tree's own config. */
const depcruise = (root: string) =>
  spawnSync(join(REPO, 'node_modules', '.bin', 'depcruise'), ['packages', 'apps/bridge/src', '--config', '.dependency-cruiser.cjs'], { cwd: root, encoding: 'utf8' });

/** depcruise's result with `line` appended to `path`; the file is restored afterwards. */
function cruiseWith(root: string, path: string, line: string) {
  const file = join(root, path);
  const original = readFileSync(file);
  try {
    appendFileSync(file, `\n${line}\n`);
    return depcruise(root);
  } finally {
    writeFileSync(file, original);
  }
}

describe(`the depcruise rule ${RULE} (R0)`, { timeout: 180_000 }, () => {
  let root: string;
  beforeAll(() => {
    root = scratchTree();
  });

  it('the config declares the rule', () => {
    expect(readFileSync(join(REPO, '.dependency-cruiser.cjs'), 'utf8')).toContain(RULE);
  });

  // The scratch tree keeps only the workspace links of `node_modules`, so depcruise also reports npm imports it cannot
  // resolve there; these tests read only whether the rule is among its findings (`pnpm depcruise` checks the worktree).
  it('the tree as it is does not break it', () => {
    const r = depcruise(root);
    expect(r.stdout).toMatch(/error|✔|no dependency violations/);
    expect(r.stdout + r.stderr).not.toContain(RULE);
  });

  it.each([
    ['the step (an entry)', 'packages/engine/src/step/step.ts', "import '@pitwall/domain';"],
    ['a recorder', 'packages/engine/src/recorders/laps.ts', "import type { Known as _K } from '@pitwall/domain';"],
    ['the decision sidecars (a bridge walk file)', 'apps/bridge/src/pipeline/decision-sidecars.ts', "import type { Known as _K } from '@pitwall/domain';"],
  ])('%s importing the domain index fails it', (_what, path, line) => {
    const r = cruiseWith(root, path, line);
    expect(r.status).not.toBe(0);
    expect(r.stdout).toContain(`${RULE}: ${path}`);
  });

  it('the same file importing the domain by subpath passes', () => {
    const r = cruiseWith(root, 'packages/engine/src/step/step.ts', "import type { Known as _K } from '@pitwall/domain/known';");
    expect(r.stdout + r.stderr).not.toContain(RULE);
  });

  it('a file outside the walk may import the domain index', () => {
    const r = cruiseWith(root, 'packages/engine/src/calc/scheduler.ts', "import type { Known as _K } from '@pitwall/domain';");
    expect(r.stdout + r.stderr).not.toContain(RULE);
  });
});
