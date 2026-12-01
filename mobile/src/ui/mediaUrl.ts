import { THETA_URL } from "../config";

/** Server avatar paths can be relative (`/media/…`); resolve against the instance. Its own module: `GroupTile` needs it, and `Avatar` draws a `GroupTile`. */
export const mediaUrl = (u: string | null | undefined) => (u ? new URL(u, THETA_URL).toString() : null);
