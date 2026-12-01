/**
 * A picture-less group's initials and colours (src/groups/tileColors.ts,
 * against the web's) and the crop arithmetic (src/ui/CropMath.ts). No test runner in mobile/, so plain asserts; run from
 * mobile/:
 *
 *   node scripts/check-groups.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-groups-"));
const load = (f) => {
  const js = ts.transpileModule(fs.readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const file = path.join(out, path.basename(f).replace(/\.ts$/, ".js"));
  fs.writeFileSync(file, js);
  return require(file);
};
const eq = (a, b) => assert.deepStrictEqual(a, b);

// A group without a picture: the web's initials and colour pair (lib/tileColors.ts), the same for a group in both.
const tc = load("src/groups/tileColors.ts");
eq(tc.initialsOf("Sønderlundskvarteret Grønne Fællesskab"), "SG");
eq(tc.initialsOf("Albumklubben"), "Al");
eq(tc.initialsOf("(Claude) test"), "CT");
eq(tc.initialsOf("🌱 Haven"), "🌱H");
eq(tc.initialsOf("østerbro", 1), "Ø");
eq(tc.initialsOf(""), "");
eq(tc.defaultTileColors(0), tc.defaultTileColors(12));
assert.notDeepStrictEqual(tc.defaultTileColors(7), tc.defaultTileColors(8));
const web = fs.readFileSync("../next-app/lib/tileColors.ts", "utf8").match(/background: "#[0-9A-F]{6}", letter: "#[0-9A-F]{6}"/g);
const app = fs.readFileSync("src/groups/tileColors.ts", "utf8").match(/background: "#[0-9A-F]{6}", letter: "#[0-9A-F]{6}"/g);
eq(app, web);

const c = load("src/ui/CropMath.ts");
// A 4000×3000 photo in a 320×100 frame (16:5): covered at 320/4000 = 0.08.
const img = { width: 4000, height: 3000 };
const frame = { width: 320, height: 100 };
eq(c.coverScale(img, frame), 0.08);
// Centred, no zoom: the full width, a 1250-px band through the middle.
eq(c.cropRect(img, frame, { zoom: 1, x: 0, y: 0 }), { originX: 0, originY: 875, width: 4000, height: 1250 });
// Moved as far down as it goes (the image's top edge at the frame's): the top band.
const top = c.clampOffset(img, frame, 1, 0, 10000);
eq(top, { x: 0, y: 70 }); // (3000·0.08 − 100) / 2
eq(c.cropRect(img, frame, { zoom: 1, ...top }), { originX: 0, originY: 0, width: 4000, height: 1250 });
// Zoomed 2× and dragged left: the right half's band, never outside the image.
const z = { zoom: 2, ...c.clampOffset(img, frame, 2, -99999, 0) };
eq(z, { zoom: 2, x: -160, y: 0 });
eq(c.cropRect(img, frame, z), { originX: 2000, originY: 1188, width: 2000, height: 625 });
// Zoomed out to the whole photo inside the frame (OSO-1589): 100 high, 133⅓ wide, so 0.41667 of the cover zoom.
const mz = c.minZoom(img, frame);
eq(Math.round(mz * 1e5), 41667);
// Inside the frame sideways (93⅓ of room each way), covering it top to bottom (none).
const bands = c.clampOffset(img, frame, mz, -99999, 50);
eq([Math.round(bands.x * 100), Math.round(bands.y * 100)], [-9333, 0]);
// The whole photo is the piece; it lands at the left edge of a 2048 × 640 save.
eq(c.cropRect(img, frame, { zoom: mz, ...bands }), { originX: 0, originY: 0, width: 4000, height: 3000 });
eq(c.bandLayout(img, frame, { zoom: mz, ...bands }), { width: 2048, height: 640, piece: { x: 0, y: 0, width: 853, height: 640 } });
// Centred, it sits in the middle: (2048 - 853) / 2.
eq(c.bandLayout(img, frame, { zoom: mz, x: 0, y: 0 }).piece, { x: 597, y: 0, width: 853, height: 640 });
// At zoom 1 nothing changed: a gap never opens.
eq(c.clampOffset(img, frame, 1, 99999, 0), { x: 0, y: 0 });

// Udforsk grupper's order from a link (OSO-1430): Anbefalet by default, an old
// `favourite` (Mest aktive) and anything unknown included; the web's `naermest`.
const ds = load("src/groups/directorySort.ts");
eq(ds.SORTS, ["recommended", "largest", "newest", "nearest"]);
eq(ds.sortOfLink(undefined), "recommended");
eq(ds.sortOfLink("favourite"), "recommended");
eq(ds.sortOfLink("nonsense"), "recommended");
eq(ds.sortOfLink("largest"), "largest");
eq(ds.sortOfLink("naermest"), "nearest");

// Kun offentlige on the wire (OSO-1430): the switch's one conversion, which
// the directory, its count and Nærmest all spread into their query.
// On is `public: "true"`; off leaves the key out; `"false"` is never sent.
const po = load("src/groups/publicOnly.ts");
eq(po.publicParam(true), { public: "true" });
eq(po.publicParam(false), {});
assert.ok(!("public" in po.publicParam(false)));
// Nærmest's call, which takes the switch itself (`api.ts` loads `./publicOnly`, written above).
const api = load("src/groups/api.ts");
const sent = [];
const calls = api.groupListCalls((req) => {
  sent.push(req);
  return Promise.resolve({ data: null });
});
calls.nearGroups(true);
calls.nearGroups();
eq(sent[0].query, { public: "true" });
eq(sent[1].query, {});

console.log("groups + crop: all assertions passed");
