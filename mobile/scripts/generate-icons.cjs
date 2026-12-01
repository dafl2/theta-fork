/**
 * The app's icons and splash, rendered from the Theta mark's vector source
 * (`OUTER`/`HOLE` in next-app/components/LogoIdent.tsx), so they are sharp at
 * every size and change when the mark does. Run from the repo root:
 *
 *   node mobile/scripts/generate-icons.cjs
 *
 * Uses the `sharp` that next-app already installs.
 */
const fs = require("fs");
const path = require("path");
const sharp = require(require.resolve("sharp", { paths: [path.resolve("next-app")] }));

// The Theta mark, from the web app's own vector source.
const src = fs.readFileSync("next-app/components/LogoIdent.tsx", "utf8");
const OUTER = /const OUTER =\s*"([^"]+)"/.exec(src)[1];
const HOLE = /const HOLE =\s*"([^"]+)"/.exec(src)[1];
// Bounds of OUTER in its 512 space: x 105–404, y 27–493.
const BX = 105, BY = 27, BW = 299, BH = 466;

function svg(size, markHeight, { bg = null, ink = "#000" } = {}) {
  const s = markHeight / BH;
  const tx = (size - BW * s) / 2 - BX * s;
  const ty = (size - BH * s) / 2 - BY * s;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
${bg ? `<rect width="${size}" height="${size}" fill="${bg}"/>` : ""}
<path fill="${ink}" fill-rule="evenodd" transform="translate(${tx} ${ty}) scale(${s})" d="${OUTER} ${HOLE}"/></svg>`);
}

const out = "mobile/assets";
const jobs = [
  // iOS: opaque, no transparency allowed. Mark ~79% of the height — half the
  // padding it first had; iOS's own corner mask frames it.
  ["icon.png", svg(1024, 808, { bg: "#ffffff" }), { flatten: "#ffffff" }],
  // Android adaptive: launchers mask to a shape (often a circle) inside a 66%
  // safe zone. The mark's corners must stay in that circle: its bounding box is
  // 0.64 wide per 1 tall, so the diagonal is 1.19 × the height ≤ 676 → 560.
  ["android-icon-foreground.png", svg(1024, 560)],
  ["android-icon-monochrome.png", svg(1024, 560)],
  // Splash: the mark alone; expo-splash-screen centres it on the background colour.
  ["splash-icon.png", svg(1024, 900)],
  ["splash-icon-dark.png", svg(1024, 900, { ink: "#ffffff" })],
];
(async () => {
  for (const [name, buf, opt] of jobs) {
    let img = sharp(buf, { density: 144 }).resize(1024, 1024);
    if (opt && opt.flatten) img = img.flatten({ background: opt.flatten }).removeAlpha();
    await img.png().toFile(path.join(out, name));
    const m = await sharp(path.join(out, name)).metadata();
    console.log(name, m.width + "x" + m.height, m.hasAlpha ? "alpha" : "opaque");
  }
})();
