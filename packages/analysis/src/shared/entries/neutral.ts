// The neutral starting values of the race model's entries (the amended default rule, point 4; Plan 1 F8): what the
// from-neutral check (`--from-neutral`, M11; Plan 2's held-out checks; Plan 3's first learning) puts in place of every
// declared default, so learning must rediscover the expected values itself and a good default never hides a broken
// estimator. Neutral: offsets 0, factors 1×, slopes 0, count rates (`perLap`, pooled on the log-rate, R43) and absolute
// quantities the middle of their range, each τ a wide prior of its own; spreads at least the entry's range / 4. The game's ratings stay as stated: they are inputs.
import type { EntryKey } from '@pitwall/domain';

/** One entry's neutral start, or `gameStated`: a game input (a rating), never learned, kept as the game states it. */
export type Neutral = { value: number; spread: number; note: string } | { gameStated: true; note: string };

/** The neutral starts of a unit's entries, by key. */
export type NeutralValues = Readonly<Record<EntryKey, Neutral>>;
