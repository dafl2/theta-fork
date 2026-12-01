#!/usr/bin/env node
// Generates src/modules/places/boundaries.json (OSO-1342, group pins).
//
// Usage: node scripts/generate-boundaries.mjs <kommuner.geojson> <regioner.geojson> <postnumre.geojson>
//
// Output: Record<token, { bbox, c, polys }> where token is `kommune:0751`,
// `region:1082` or `postnummer:8000` (the vocabulary of groups/place-names.json).
// AXIS ORDER IS DELIBERATE:
//   c     = [lat, lng]                       (an inner point, always inside the shape)
//   bbox  = [minLng, minLat, maxLng, maxLat] (GeoJSON order)
//   polys = GeoJSON MultiPolygon coordinates, points are [lng, lat]
// Coordinates are rounded to 5 decimals; shapes are simplified (interval=20 m, keep-shapes).
//
// Source of the committed data (interim): github.com/ok-dk/dagi, a public copy of DAGI
//   https://raw.githubusercontent.com/ok-dk/dagi/master/geojson/{kommuner,regioner,postnumre}.geojson
//   Data date: last upstream commit 2015-02-09 (OLD: postnumre/kommuner may have drifted since).
//   That file only has Copenhagen as range bundles ("1000-1499", "1500-1799", "1800-1899"),
//   which are skipped, so the individual 1xxx postnumre have no shape (see NO_SHAPE in the test).
//   TODO before merge: swap in fresh DAGI from Dataforsyningen and rerun this script.
//   (The DAWA API closed 2026-10-01; do not rely on api.dataforsyningen.dk.)
// Download the files into backend/scripts/dagi/ (git-ignored) and pass them as paths.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [kommuner, regioner, postnumre] = process.argv.slice(2);
if (!postnumre) {
  console.error("usage: generate-boundaries.mjs <kommuner.geojson> <regioner.geojson> <postnumre.geojson>");
  process.exit(1);
}

const INTERVAL = 20;
const mapshaper = fileURLToPath(new URL("../node_modules/.bin/mapshaper", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "boundaries-"));
const r5 = (n) => Math.round(n * 1e5) / 1e5;

function run(args) {
  execFileSync(mapshaper, args, { stdio: ["ignore", "ignore", "inherit"] });
}

function layer(file, name, prefix, codeField) {
  const poly = join(tmp, `${name}.json`);
  run([file, "-proj", "wgs84", "-simplify", `interval=${INTERVAL}`, "keep-shapes",
    "-o", poly, "format=geojson", "precision=0.00001"]);
  const polys = JSON.parse(readFileSync(poly, "utf8")).features;
  console.error(`${name}: first feature properties`, polys[0].properties);

  const out = {};
  polys.forEach((f) => {
    const raw = String(f.properties[codeField] ?? "");
    // The 2015 postnumre file has Copenhagen bundles like "1000-1499": no single code, skip.
    if (name === "postnumre" && /^\d{4}-\d{4}$/.test(raw)) return;
    const code = raw.padStart(4, "0");
    if (!/^\d{4}$/.test(code)) throw new Error(`${name}: bad code ${raw}`);
    const g = f.geometry;
    if (!g) return;
    const rings = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    const rounded = rings.map((p) => p.map((ring) => ring.map(([x, y]) => [r5(x), r5(y)])));
    (out[`${prefix}:${code}`] ??= { polys: [] }).polys.push(...rounded);
  });
  return out;
}

const merged = {
  ...layer(kommuner, "kommuner", "kommune", "KOMKODE"),
  ...layer(regioner, "regioner", "region", "REGIONKODE"),
  ...layer(postnumre, "postnumre", "postnummer", "POSTNR_TXT"),
};

// c = inner point of the LARGEST polygon of the merged shape (not the first part), so it
// sits in the main body of multi-part areas (islands, several rows with one code).
const ringArea = (r) => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
};
const tokens = Object.keys(merged).sort();
const largest = tokens.map((token) => ({
  type: "Feature",
  properties: { token },
  geometry: {
    type: "Polygon",
    coordinates: merged[token].polys.reduce((m, p) => (ringArea(p[0]) > ringArea(m[0]) ? p : m)),
  },
}));
const largestIn = join(tmp, "largest.json");
const innerOut = join(tmp, "largest-pts.json");
writeFileSync(largestIn, JSON.stringify({ type: "FeatureCollection", features: largest }));
run([largestIn, "-points", "inner", "-o", innerOut, "format=geojson"]);
const inner = Object.fromEntries(
  JSON.parse(readFileSync(innerOut, "utf8")).features.map((f) => [f.properties.token, f.geometry.coordinates]),
);

const result = {};
for (const token of tokens) {
  const { polys } = merged[token];
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const p of polys) for (const [x, y] of p[0]) {
    minLng = Math.min(minLng, x); maxLng = Math.max(maxLng, x);
    minLat = Math.min(minLat, y); maxLat = Math.max(maxLat, y);
  }
  const [cLng, cLat] = inner[token];
  result[token] = { bbox: [minLng, minLat, maxLng, maxLat], c: [r5(cLat), r5(cLng)], polys };
}

const outFile = fileURLToPath(new URL("../src/modules/places/boundaries.json", import.meta.url));
writeFileSync(outFile, JSON.stringify(result));
rmSync(tmp, { recursive: true, force: true });
console.error(`wrote ${Object.keys(result).length} shapes to ${outFile}`);
