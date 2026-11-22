// The ratings file (C62b): the game's driver ratings, one committed file per game version in `data/ratings/<version>.json`,
// produced outside pitwall. Its values reach a run only as declared defaults through the run snapshot (C62a). JSON-safe.

/** One driver's ratings; `idFrom`: where the game driver id came from (Participants or the game's PDF); `null`: not rated. */
export type DriverRatings = { name: string; idFrom: 'participants' | 'pdf'; overall: number | null; pace: number | null; awareness: number | null; experience: number | null; racecraft: number | null };
export type RatingsFile = { version: string; gameVersions: string[]; source: string; publishedAt: string; drivers: Record<string /* game driver id */, DriverRatings> };
