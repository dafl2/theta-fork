/** OSO-1283: "Gentag" in the event form. Lives outside db/schema so routes and modules may import it. */
export const SERIES_REPEATS = ["weekly", "biweekly", "triweekly", "monthly"] as const;
export type SeriesRepeat = (typeof SERIES_REPEATS)[number];
