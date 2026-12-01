import type { components } from "@theta/api-client";

type Point = components["schemas"]["Point"];

export const samePoint = (a: Point | null, b: Point | null) =>
  a === b || (!!a && !!b && a.lat === b.lat && a.lng === b.lng);

type Place = { baseLocation: string | null; point: Point | null };

/**
 * What a group form sends for its place (OSO-1329), against what is saved:
 * a pin alone when it moved (the server makes the area its kommune); an area
 * with `point: null` when either changed; nothing when nothing did.
 */
export function placePatch(next: Place, saved: Place): { baseLocation?: string | null; point?: Point | null } {
  if (next.point) return samePoint(next.point, saved.point) ? {} : { point: next.point };
  if (next.baseLocation === saved.baseLocation && !saved.point) return {};
  return { baseLocation: next.baseLocation, point: null };
}
