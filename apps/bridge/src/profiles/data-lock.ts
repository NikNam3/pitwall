// The bridge's lock on its data dir (race model Plan 2 Task M12; handoff Q6 b; C61 "one rebuild service"; review D5, G7,
// H7): `<data dir>/bridge.lock` holds the running bridge's pid, beside today's `drivers/.lock` (which stays until Plan 3
// migrates the drivers store; the bridge holds both). The diagnostic CLIs read it to rebuild nothing beside a bridge.

/** Takes `<data dir>/bridge.lock` with this process's pid; throws naming the lock and its pid while a live process holds it (a dead pid's lock is taken over). Returns the release. */
export function holdBridgeLock(_dataDir: string): () => void {
  throw new Error('M12 implement phase');
}

/** The live process holding `<data dir>/bridge.lock`; `null` when none does (no lock, or a dead pid's). */
export function bridgeHolds(_dataDir: string): { pid: number } | null {
  throw new Error('M12 implement phase');
}
