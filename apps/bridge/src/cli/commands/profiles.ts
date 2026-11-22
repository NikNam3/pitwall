// `pitwall profiles check <estimatorId> [--leave session|round] [--track <id>] [--from-neutral] [--json <file>]
// [--against <file>]` (race model Plan 1 Task M11; design §13; the amended default rule 4): the held-out check of one
// estimator over the complete stored sessions, read through the weekend repository as projections (C28), each made
// current first (C61), with the values it fixes from the profile store (resolved; `--from-neutral`: every declared
// default replaced by its entry's neutral start). A diagnostic command (C47): it stores and publishes nothing. Stub of
// the test phase.
import type { Estimator } from '@pitwall/engine/readers';
import type { CliIo } from '../io.ts';

/** The options of `pitwall profiles check`. */
export type CheckOptions = { estimator: string; leave: 'session' | 'round'; track?: number; fromNeutral: boolean; json?: string; against?: string };

/** The flags `pitwall profiles` reads. */
export type ProfilesValues = { leave?: string | undefined; track?: string | undefined; 'from-neutral'?: boolean | undefined; json?: string | undefined; against?: string | undefined };

/** `check <estimatorId>` with its flags (`--leave` defaults to `session`); a usage error otherwise. */
export function parseCheckArgs(positionals: readonly string[], values: ProfilesValues): CheckOptions {
  void positionals;
  void values;
  throw new Error('not implemented');
}

/** The registered estimator `id`; a usage error naming the registered ids otherwise. */
export function findEstimator(id: string, estimators: readonly Estimator<unknown>[]): Estimator<unknown> {
  void id;
  void estimators;
  throw new Error('not implemented');
}

export async function run(positionals: string[], values: ProfilesValues, io: CliIo): Promise<number> {
  void positionals;
  void values;
  void io;
  throw new Error('not implemented');
}
