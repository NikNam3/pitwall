// The driver-role guard (contract C39; CFIX finding 1): which driver role a car's frame belongs to is answered by one
// engine reader helper; no unit repeats it. The role a car's driver has now is `driverRoleNow` (engine `readers`):
// `stop-cost`, `tyre-model`, `race-interaction` and `driver-noise` call it, and none of the five units below derives the
// current role itself, neither from `roleFramesOf`'s open range nor by reading the open car-driver spans. A fact's
// membership in a car-driver span through the projection module (`membershipOf`, `membershipByStretch`, C26) stays allowed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ANALYSIS_SRC = join(ROOT, 'packages', 'analysis', 'src');

/** The units the guard covers; each but `lap-model` reads a car's role now. */
const UNITS = ['stop-cost', 'tyre-model', 'race-interaction', 'driver-noise', 'lap-model'] as const;
const CALLERS = ['stop-cost', 'tyre-model', 'race-interaction', 'driver-noise'] as const;

/** `text` without its comments (line and block), so a doc comment naming a helper is no call of it. */
const codeOf = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** Every `.ts` file under `dir`. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

const CAR_DRIVER_ID = String.raw`(?:'car-driver'|"car-driver"|CAR_DRIVER|carDriverSpans\.machine)`;

/** What derives a role now outside the engine's reader: `roleFramesOf`, or a read of the open car-driver spans. */
const FORBIDDEN: ReadonlyArray<[string, RegExp]> = [
  ['roleFramesOf', /\broleFramesOf\b/],
  ['an open car-driver span read', new RegExp(String.raw`byMachine\s*\[\s*${CAR_DRIVER_ID}\s*\]`)],
  ['a car-driver span picked by its machine', new RegExp(String.raw`\.machine\s*===\s*${CAR_DRIVER_ID}`)],
];

describe('the role now comes from driverRoleNow only (C39)', () => {
  it.each(UNITS)('%s derives no role now itself', (unit) => {
    const hits = sourceFiles(join(ANALYSIS_SRC, unit)).flatMap((file) => {
      const code = codeOf(readFileSync(file, 'utf8'));
      return FORBIDDEN.filter(([, pattern]) => pattern.test(code)).map(([what]) => `${relative(ROOT, file)}: ${what}`);
    });
    expect(hits).toEqual([]);
  });

  // Simulator switch B (ruling Q4 b): `rolesOf` (shared/model-values) is the one owner of a car's role and calls
  // `driverRoleNow`; a caller may read the role through either.
  it.each(CALLERS)('%s reads the role now through driverRoleNow or rolesOf', (unit) => {
    const calls = sourceFiles(join(ANALYSIS_SRC, unit)).some((file) => /\b(?:driverRoleNow|rolesOf)\s*\(/.test(codeOf(readFileSync(file, 'utf8'))));
    expect(calls).toBe(true);
  });
});
