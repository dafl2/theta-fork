// Regenerates `public/emoji/noto/` — one picture per emoji in the catalog,
// drawn with Noto Color Emoji, for the reaction picker and the reaction pills
// on the web and in the app (OSO-1293). Run:
//
//   cd next-app && node scripts/generate-noto-emoji.mjs <path/to/NotoColorEmoji.ttf>
//
// The font is NOT in the repo: take `2D/fonts/NotoColorEmoji.ttf` from
// https://github.com/googlefonts/noto-emoji. It is under the SIL Open Font
// License 1.1, and the pictures are a format conversion of its bitmaps: a
// Modified Version in the licence's terms, so they ship under the same licence
// with Google's copyright line, in `public/emoji/noto/LICENSE` (a run keeps it).
//
// WHY PICTURES AND NOT THE FONT. A reaction should look the same to everyone
// (Thea: "at man tør stole på at det udtryk man ønsker, kommer rigtigt
// afsted"), and no one font file does that. The Google Fonts build is COLRv1,
// which Safari does not draw; the classic one is CBDT, which neither Safari,
// Firefox nor iOS's CoreText draws. A picture draws everywhere, and the app can
// show it with expo-image, which it already has: no native change.
//
// DRAWN FROM THE FONT, not copied from the repo's `2D/png/`: those have no
// flags (the font waves them at build time) and miss the keycaps, and one
// source for all 1,914 keeps them alike. At 109px the CBDT strike is drawn
// 1:1 (each glyph is a 136x128 bitmap, baseline at 101), then scaled into a
// SIZE square, centred.
//
// ONLY THE CATALOG (`lib/data/emoji.json`): it is every emoji either picker
// offers. A reaction outside it (an old one, a skin tone typed elsewhere) has
// no file and falls back to the system's glyph: `notoEmojiPath` names a file,
// the renderer copes with a 404. One the font cannot draw is printed at the
// end: add its key to `NO_FILE` in lib/emoji/noto.ts, so it is never asked for.
//
// WEBP, LOSSY AT 0.8 AND 96PX: the largest reaction face is 35pt on a phone
// held mid-drag (3x: ~100px). The set is ~4.9 MB (~2.5 KB a face, fetched one
// by one as they are shown); as PNG it was 13 MB. expo-image and every browser
// we support decode WebP.
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { notoEmojiKey } from "../lib/emoji/noto.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "public", "emoji", "noto");
const SIZE = 96;
const QUALITY = 0.8;

const fontPath = process.argv[2];
if (!fontPath) throw new Error("usage: node scripts/generate-noto-emoji.mjs <NotoColorEmoji.ttf>");
const font = readFileSync(fontPath);
const catalog = JSON.parse(readFileSync(join(HERE, "..", "lib", "data", "emoji.json"), "utf8"));
const chars = catalog.emoji.map(([char]) => char);

const browser = await chromium.launch();
const page = await browser.newPage();
// A made-up origin, so the font loads as a webfont without a server.
await page.route("https://noto.invalid/**", (route) =>
  route.request().url().endsWith("/font.ttf")
    ? route.fulfill({ body: font, contentType: "font/ttf" })
    : route.fulfill({ body: "<!doctype html><title>noto</title>", contentType: "text/html" })
);
await page.goto("https://noto.invalid/");

const drawn = await page.evaluate(
  async ({ chars, size, quality }) => {
    const face = new FontFace("NotoCBDT", "url(https://noto.invalid/font.ttf)");
    await face.load();
    document.fonts.add(face);
    const strike = document.createElement("canvas");
    strike.width = 136;
    strike.height = 128;
    const s = strike.getContext("2d");
    s.font = "109px NotoCBDT";
    const out = document.createElement("canvas");
    out.width = out.height = size;
    const o = out.getContext("2d");
    o.imageSmoothingQuality = "high";
    const h = Math.round((128 * size) / 136);
    const result = {};
    for (const char of chars) {
      // One glyph is 136 wide: anything else is a sequence the font does not
      // join, or a codepoint it lacks and another font drew. Some sequences
      // join only without their U+FE0F (⛓️‍💥), so that is the second try.
      const text = [char, char.replace(/\uFE0F/g, "")].find((t) => s.measureText(t).width === 136);
      if (!text) {
        result[char] = null;
        continue;
      }
      s.clearRect(0, 0, 136, 128);
      s.fillText(text, 0, 101);
      o.clearRect(0, 0, size, size);
      o.drawImage(strike, 0, 0, 136, 128, 0, Math.round((size - h) / 2), size, h);
      result[char] = out.toDataURL("image/webp", quality).split(",")[1];
    }
    return result;
  },
  { chars, size: SIZE, quality: QUALITY }
);
await browser.close();

// The pictures, not the folder: LICENSE stays.
mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (f.endsWith(".webp")) rmSync(join(OUT, f));
let bytes = 0;
const missing = [];
for (const [char, data] of Object.entries(drawn)) {
  if (!data) {
    missing.push(char);
    continue;
  }
  const buf = Buffer.from(data, "base64");
  bytes += buf.length;
  writeFileSync(join(OUT, `${notoEmojiKey(char)}.webp`), buf);
}
console.log(`${readdirSync(OUT).filter((f) => f.endsWith(".webp")).length} files, ${bytes} bytes`);
if (missing.length) console.log(`not in the font: ${missing.join(" ")}`);
