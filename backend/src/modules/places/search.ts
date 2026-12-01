import { config } from "../../config.ts";
import { Problem } from "../../http/problems.ts";
import { PointSchema } from "../../schemas/places.ts";
import { roundPoint, type Point } from "./areas.ts";

/**
 * Address search for the pin picker: Dataforsyningen's GSearch, `husnummer`
 * resource (an address without floor or door, which is what a pin wants).
 *
 * SOURCE OF THE RESPONSE SHAPE (OSO-1342, unverified against the live API:
 * there was no token when this was written and GSearch refuses anonymous
 * calls): the GSearch model class
 * https://github.com/SDFIdk/gsearch/blob/main/src/main/java/dk/dataforsyningen/gsearch/datamodel/Husnummer.java
 * and its karate test
 * https://github.com/SDFIdk/gsearch/blob/main/src/test/resources/karate/husnummer.feature
 * plus doc/README.md there. A response is a JSON array; each hit has
 * `visningstekst` (the display address) and `geometri`, a GeoJSON
 * `MultiPoint` in the `srid` asked for (documented values include 4326).
 * `test/fixtures/gsearch-husnummer.json` is built from that model.
 *
 * GeoJSON order is [lng, lat], but the axis order GSearch uses for 4326 is
 * not documented, so the pair is assigned by range: Denmark's latitudes
 * (54..58) and longitudes (7..16) never overlap. A pair that fits neither way
 * round is dropped.
 *
 * The user's query is personal data (an address): it is never logged here.
 */

const TIMEOUT_MS = 5_000;
const MAX_HITS = 8;

type Pair = [number, number];

function toPoint(value: unknown): Point | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const [a, b] = value as Pair;
  for (const [lat, lng] of [[b, a], [a, b]]) {
    const parsed = PointSchema.safeParse({ lat, lng });
    if (parsed.success) return parsed.data;
  }
  return null;
}

export type PlaceHit = { label: string; point: Point };

export async function searchPlaces(q: string, fetchImpl: typeof fetch = fetch): Promise<PlaceHit[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const { DATAFORSYNINGEN_TOKEN: token, PLACES_SEARCH_URL: base } = config();
  // Unconfigured is a deployment choice (one boot warning says so), not a fault to page about.
  if (!token) throw new Problem("placesUnavailable", { expected: true });

  const url = new URL(`${base.replace(/\/+$/, "")}/husnummer`);
  url.searchParams.set("q", term);
  url.searchParams.set("limit", String(MAX_HITS));
  url.searchParams.set("srid", "4326");
  url.searchParams.set("token", token);

  let body: unknown;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`GSearch ${res.status}`);
    body = await res.json();
  } catch {
    throw new Problem("placesUnavailable");
  }
  if (!Array.isArray(body)) throw new Problem("placesUnavailable");

  const hits: PlaceHit[] = [];
  for (const raw of body) {
    const label = (raw as { visningstekst?: unknown } | null)?.visningstekst;
    const coordinates = (raw as { geometri?: { coordinates?: unknown[] } } | null)?.geometri?.coordinates;
    // Six decimals, as a stored pin is (roundPoint): a picked hit then equals what is saved.
    const point = roundPoint(toPoint(coordinates?.[0]));
    if (typeof label === "string" && label !== "" && point) hits.push({ label, point });
    if (hits.length === MAX_HITS) break;
  }
  return hits;
}
