import { groupsRepo } from "../../../data/index.ts";
import { areasAt } from "../../places/areas.ts";
import { RESULT_LIMIT, type BotTool } from "./types.ts";

const NEAR_LIMIT = 3;
const NEAR_RADIUS_M = 25_000;

/** The web's format: under 1 km metres rounded to 50, under 10 km one decimal (comma), else whole km. */
function distanceLabel(m: number): string {
  const metres = Math.round(m / 50) * 50;
  if (metres < 1000) return `${metres} m`;
  if (m < 10_000) return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
  return `${Math.round(m / 1000)} km`;
}

/**
 * A group WITH a pin (OSO-1342) gets at most 3 pinned groups within 25 km by
 * real distance, then fills up with area-only groups whose area contains its
 * pin. A group
 * WITHOUT a pin keeps the older rule, decided in the grilling session this
 * feature came out of: `baseLocation` is a categorical token
 * (`postnummer:`/`kommune:`/`region:`), so "nearby" means "another group with
 * the exact same token", not physical distance.
 */
export const nearbyGroupsTool: BotTool = {
  label: "Find grupper i nærheden",
  schema: {
    name: "nearby_groups",
    description:
      "Find other groups near this one. If this group has a pin: up to 3 pinned groups within 25 km (with distance), plus groups in the same area. Otherwise: groups with the exact same postal code, municipality, or region token as this group's own location. Takes no arguments.",
    parameters: { type: "object", properties: {} },
  },
  async execute(ctx, groupId) {
    const group = await groupsRepo.findGroupById(ctx, groupId);
    if (group?.locationLat != null && group.locationLng != null) {
      const origin = { lat: group.locationLat, lng: group.locationLng };
      const nearHits = await groupsRepo.listNearGroups(ctx, {
        origin,
        limit: RESULT_LIMIT,
        excludeGroupId: groupId,
      });
      const inArea = await groupsRepo.listGroupsInAreas(ctx, {
        tokens: areasAt(origin),
        limit: RESULT_LIMIT,
        excludeGroupId: groupId,
      });
      const near = nearHits.filter((g) => g.distanceM <= NEAR_RADIUS_M).slice(0, NEAR_LIMIT);
      const distances = new Map(near.map((g) => [g.id, g.distanceM]));
      const nearIds = near.map((g) => g.id);
      const areaIds = inArea.slice(0, RESULT_LIMIT - nearIds.length);
      const rows = await groupsRepo.findListedGroupsByIds(ctx, [...nearIds, ...areaIds]);
      if (rows.length === 0) return "Ingen andre grupper fundet i nærheden.";
      const line = (g: (typeof rows)[number], i: number) => {
        const d = distances.get(g.id);
        return `${i + 1}. ${g.name}: ${g.description ?? "(ingen beskrivelse)"}${d === undefined ? "" : ` (${distanceLabel(d)})`}`;
      };
      const nearRows = nearIds.flatMap((id) => rows.filter((g) => g.id === id));
      const areaRows = rows.filter((g) => !nearIds.includes(g.id));
      return [
        ...(nearRows.length ? ["I nærheden:", ...nearRows.map(line)] : []),
        ...(areaRows.length ? ["I samme område:", ...areaRows.map((g, i) => line(g, nearRows.length + i))] : []),
      ].join("\n");
    }
    if (!group?.baseLocation) {
      return "Denne gruppe har ikke en angivet lokation, så der kan ikke søges efter nærliggende grupper.";
    }

    const hits = await groupsRepo.nearbyGroups(ctx, {
      location: group.baseLocation,
      excludeGroupId: groupId,
      limit: RESULT_LIMIT,
    });
    if (hits.length === 0) return "Ingen andre grupper fundet på samme sted.";

    return hits
      .map((g, i) => `${i + 1}. ${g.name}: ${g.description ?? "(ingen beskrivelse)"}`)
      .join("\n");
  },
};
