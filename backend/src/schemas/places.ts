import { z } from "zod";

/**
 * A point in Denmark, WGS84. The box is the one the `groups_location_point`
 * and `events_location_point` CHECKs hold (drizzle/0133); whether the point is
 * inside a kommune is a separate question, asked by the route (`areasAt`).
 */
export const PointSchema = z
  .object({
    lat: z.number().min(54.4).max(57.9),
    lng: z.number().min(7.9).max(15.3),
  })
  .meta({ id: "Point", description: "A point in Denmark, WGS84 degrees." });

/** One address search hit: the provider's display text and where it is. */
export const PlaceHitSchema = z
  .object({ label: z.string(), point: PointSchema })
  .meta({ id: "PlaceHit", description: "An address from the address search, with its point." });

const LatLng = z.tuple([z.number(), z.number()]);

/** An area's outline: `GET /places/areas/{token}/shape`. */
export const AreaShapeSchema = z
  .object({
    /** `[[south, west], [north, east]]`. */
    bbox: z.tuple([LatLng, LatLng]),
    /** Polygons, each an outer ring then its holes; a ring is `[lat, lng]` pairs. */
    polygons: z.array(z.array(z.array(LatLng))),
  })
  .meta({ id: "AreaShape", description: "The simplified outline of a region, kommune or postnummer." });
