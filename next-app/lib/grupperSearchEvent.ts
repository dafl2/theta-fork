/**
 * The Native app's search reaching the map it embeds (`/grupper?view=map`,
 * `native-embedded`): `CustomEvent<string>` with the text typed, sent by
 * `mobile/src/groups/DirectoryScreen.tsx`. Its own file, with no imports, so
 * the app can read it.
 */
export const GRUPPER_SEARCH_EVENT = "theta:grupper-search";

/**
 * The same search, left on `window` beside the event: the page reads it as it
 * starts, so a search sent before it was listening is not lost.
 */
export const GRUPPER_SEARCH_GLOBAL = "__thetaGrupperSearch";

/**
 * Kun offentlige the same way (OSO-1430): `CustomEvent<boolean>`, and the
 * value left on `window` beside it. The map's page keeps its position and
 * what is open when the app's switch changes, rather than loading again.
 */
export const GRUPPER_PUBLIC_EVENT = "theta:grupper-public";
export const GRUPPER_PUBLIC_GLOBAL = "__thetaGrupperPublic";
