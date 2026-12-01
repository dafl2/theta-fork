import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";

const boundariesPath = new URL("../src/modules/places/boundaries.json", import.meta.url);
const read = (u: URL) => JSON.parse(readFileSync(u, "utf8")) as Record<string, unknown>;

type Shape = { bbox: [number, number, number, number]; c: [number, number]; polys: number[][][][] };

// Postnumre without a shape. The interim DAGI copy (2015) only has Copenhagen as range
// bundles ("1000-1499" ...), so single 1xxx codes get none; the rest are codes created
// or changed after 2015. Remove entries once fresh DAGI is swapped in.
const NO_SHAPE = new Set<string>([
  "postnummer:4244", "postnummer:4245", "postnummer:4305", "postnummer:4942",
  "postnummer:4945", "postnummer:5601", "postnummer:5602", "postnummer:5603",
  "postnummer:5943", "postnummer:5965", "postnummer:6210", "postnummer:8789",
  "postnummer:8799",
]);
const isCopenhagenBundle = (t: string) => /^postnummer:1\d{3}$/.test(t);

describe("places boundaries.json", () => {
  const shapes = read(boundariesPath) as Record<string, Shape>;
  const tokens = Object.keys(read(new URL("../src/modules/groups/place-names.json", import.meta.url)));

  it("has a shape for every kommune and region token", () => {
    const missing = tokens.filter((t) => /^(kommune|region):/.test(t) && !shapes[t]);
    expect(missing).toEqual([]);
  });

  it("has a shape for every postnummer token except the NO_SHAPE allowlist", () => {
    const missing = tokens.filter((t) => t.startsWith("postnummer:") && !shapes[t] && !NO_SHAPE.has(t) && !isCopenhagenBundle(t));
    expect(missing).toEqual([]);
  });

  it("keeps each inner point c ([lat, lng]) inside its shape and inside its largest polygon", () => {
    const ringArea = (r: number[][]) => {
      let a = 0;
      for (let i = 0; i < r.length; i++) {
        const [x1, y1] = r[i] as [number, number];
        const [x2, y2] = r[(i + 1) % r.length] as [number, number];
        a += x1 * y2 - x2 * y1;
      }
      return Math.abs(a / 2);
    };
    // Even-odd over all rings: holes count as outside.
    const inside = (poly: number[][][], lng: number, lat: number) => {
      let odd = false;
      for (const ring of poly) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i] as [number, number];
          const [xj, yj] = ring[j] as [number, number];
          if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) odd = !odd;
        }
      }
      return odd;
    };
    const bad = Object.entries(shapes)
      .filter(([, s]) => {
        const [lat, lng] = s.c;
        const largest = s.polys.reduce((m, p) => (ringArea(p[0]!) > ringArea(m[0]!) ? p : m));
        return !s.polys.some((p) => inside(p, lng, lat)) || !inside(largest, lng, lat);
      })
      .map(([k]) => k);
    expect(bad).toEqual([]);
  });

  it("stays under 4 MB", () => {
    expect(statSync(boundariesPath).size).toBeLessThan(4 * 1024 * 1024);
  });
});
