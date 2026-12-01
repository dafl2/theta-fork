/**
 * THE PAGE'S COLUMNS, ONE RULE FOR EVERY PAGE (OSO-1008).
 *
 * The side menu (from `lg`), the page, and the right-hand column — `FeedAside`,
 * a group's boxes, an event's (from `aside`, 1180px: a landscape iPad). Between
 * `aside` and `roomy` (1360px) both side columns are 288px, so the page between
 * them never drops under ~540px (~525px beside a desktop scrollbar); from
 * `roomy` they are 320px.
 *
 * Without the right-hand column the page is a reading column: at most 672px,
 * centred in the room beside the menu (or the screen, below `lg`), the width
 * of the feed and of notifikationer. Before this, a group page drew its boxes
 * from `lg` and left its posts 320px at 1024px, and the feed stood at the
 * menu's edge with an empty band on its right.
 *
 * Breakpoints: `--breakpoint-aside` / `--breakpoint-roomy` in globals.css.
 */

/** The side menu's column. */
export const MENU_COLUMN = "hidden lg:block w-72 roomy:w-80 shrink-0";

/** The right-hand column. */
export const ASIDE_COLUMN = "hidden aside:block w-72 roomy:w-80 shrink-0";

/** Where `ASIDE_COLUMN` shows (`--breakpoint-aside`), for `useMediaQuery`: what the column FETCHES waits for it. */
export const ASIDE_MEDIA = "(min-width: 73.75rem)";

/** The page alone: 672px, centred — and as wide as there is room for once the right-hand column shows. */
export const READING_COLUMN = "w-full max-w-2xl mx-auto aside:max-w-none";
