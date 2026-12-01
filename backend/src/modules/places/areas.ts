import BOUNDARIES from "./boundaries.json" with { type: "json" };

export type Point = { lat: number; lng: number };

/** `bbox` and `polys` are GeoJSON [lng, lat]; `c` is [lat, lng]. */
type Shape = { bbox: [number, number, number, number]; c: [number, number]; polys: number[][][][] };

const SHAPES = BOUNDARIES as unknown as Record<string, Shape>;
/** Own keys only: a token is caller input, and `constructor` is not an area. */
const shapeOf = (token: string): Shape | undefined => (Object.hasOwn(SHAPES, token) ? SHAPES[token] : undefined);
const ENTRIES = Object.entries(SHAPES);
const KOMMUNER = ENTRIES.filter(([t]) => t.startsWith("kommune:"));
const REGIONER = ENTRIES.filter(([t]) => t.startsWith("region:"));
const POSTNUMRE = ENTRIES.filter(([t]) => t.startsWith("postnummer:"));

const COAST_FALLBACK_M = 1000;
const BBOX_GROW_DEG = 0.02;
const M_PER_DEG_LAT = 111_320;

const inBbox = (b: Shape["bbox"], lng: number, lat: number, grow = 0) =>
  lng >= b[0] - grow && lng <= b[2] + grow && lat >= b[1] - grow && lat <= b[3] + grow;

/** Even-odd over all rings of a polygon, so holes count as outside. */
function inPolygon(poly: number[][][], lng: number, lat: number): boolean {
  let odd = false;
  for (const ring of poly) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) odd = !odd;
    }
  }
  return odd;
}

const contains = (s: Shape, p: Point) =>
  inBbox(s.bbox, p.lng, p.lat) && s.polys.some((poly) => inPolygon(poly, p.lng, p.lat));

const first = (list: [string, Shape][], p: Point) => list.find(([, s]) => contains(s, p))?.[0];

/** Metres from p to the nearest ring segment of s (equirectangular). */
function distanceM(s: Shape, p: Point): number {
  const kx = M_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180);
  let best = Infinity;
  for (const poly of s.polys) {
    for (const ring of poly) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const ax = ((ring[j]![0]! - p.lng)) * kx;
        const ay = (ring[j]![1]! - p.lat) * M_PER_DEG_LAT;
        const bx = (ring[i]![0]! - p.lng) * kx;
        const by = (ring[i]![1]! - p.lat) * M_PER_DEG_LAT;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
  }
  return best;
}

function nearestKommune(p: Point): string | undefined {
  let best: string | undefined;
  let bestD = COAST_FALLBACK_M;
  for (const [token, s] of KOMMUNER) {
    if (!inBbox(s.bbox, p.lng, p.lat, BBOX_GROW_DEG)) continue;
    const d = distanceM(s, p);
    if (d <= bestD) {
      bestD = d;
      best = token;
    }
  }
  return best;
}

/** Region of a kommune: the one containing the kommune's inner point. */
function regionOf(kommune: string): string | undefined {
  const [lat, lng] = SHAPES[kommune]!.c;
  return first(REGIONER, { lat, lng });
}

/**
 * Area tokens containing `p`, most specific first: postnummer, kommune, region, `land:dk`.
 * Empty outside Denmark. A point within 1 km of a kommune but in none (the shapes are
 * simplified) takes that kommune and its region, without a postnummer.
 */
export function areasAt(p: Point): string[] {
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return [];
  const kommune = first(KOMMUNER, p);
  if (!kommune) {
    const near = nearestKommune(p);
    const region = near && regionOf(near);
    return near && region ? [near, region, "land:dk"] : [];
  }
  const postnummer = first(POSTNUMRE, p);
  const region = first(REGIONER, p) ?? regionOf(kommune);
  return [...(postnummer ? [postnummer] : []), kommune, ...(region ? [region] : []), "land:dk"];
}

export function areaCentre(token: string): Point | null {
  const s = shapeOf(token);
  return s ? { lat: s.c[0], lng: s.c[1] } : null;
}

/**
 * An area's outline for a map (the "Placering" field): its polygons as rings of
 * `[lat, lng]`, rounded to 4 decimals (about 10 m, below what the 2015
 * simplification keeps), and its box as `[[south, west], [north, east]]`.
 * Null for `land:dk` and any token without a shape.
 */
export function areaShape(token: string): { bbox: [[number, number], [number, number]]; polygons: [number, number][][][] } | null {
  const s = shapeOf(token);
  if (!s) return null;
  const r = (n: number) => Math.round(n * 1e4) / 1e4;
  return {
    bbox: [[s.bbox[1], s.bbox[0]], [s.bbox[3], s.bbox[2]]],
    polygons: s.polys.map((poly) => poly.map((ring) => ring.map(([lng, lat]) => [r(lat!), r(lng!)] as [number, number]))),
  };
}

export function areaTier(token: string): 0 | 1 | 2 | 3 {
  if (token.startsWith("postnummer:")) return 0;
  if (token.startsWith("kommune:")) return 1;
  if (token.startsWith("region:")) return 2;
  return 3;
}

/** Six decimals is about 10 cm: what a pin is worth, and what a client gets back. */
export function roundPoint(p: Point | null | undefined): Point | null {
  if (!p) return null;
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return { lat: r(p.lat), lng: r(p.lng) };
}
