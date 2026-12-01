import type { components } from "@theta/api-client";

type Point = components["schemas"]["Point"];

/**
 * "Vis rute": directions to a pin on OpenStreetMap, never Google (OSO-1545);
 * the app opens the phone's own map app (mobile/src/geo/routeHref.ts).
 * Coordinates are not rounded.
 */
export const routeHref = (p: Point): string =>
  `https://www.openstreetmap.org/directions?to=${p.lat},${p.lng}`;
