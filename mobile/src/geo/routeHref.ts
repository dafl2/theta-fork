import type { Point } from "../groups/api";

/**
 * "Vis rute": directions to a pin in the phone's own map app, never Google
 * (OSO-1545). Apple Maps on iOS, a geo: link on Android (the phone picks its
 * map app), and OpenStreetMap's directions on the web, as
 * next-app/lib/routeHref.ts. `os` is `Platform.OS`. Coordinates are not rounded.
 */
export const routeHref = (p: Point, os: string): string => {
  const at = `${p.lat},${p.lng}`;
  if (os === "ios") return `https://maps.apple.com/?daddr=${at}`;
  if (os === "android") return `geo:${at}?q=${at}`;
  return `https://www.openstreetmap.org/directions?to=${at}`;
};
