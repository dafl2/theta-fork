/**
 * The messages modules (src/i18n/messages): `tsc` already fails a key missing
 * from any language; this fails an English or Greenlandic side that still has
 * æ, ø or å in it (Greenlandic spelling has none of the three; a loanword is
 * respelled) — the web's lib/i18n/__tests__/messages.test.ts, without a
 * runner. Run from mobile/:
 *
 *   node scripts/check-i18n.cjs
 */
const fs = require("fs");
const path = require("path");

const dir = "src/i18n/messages";
const bad = [];
for (const f of fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f))) {
  const src = fs.readFileSync(path.join(dir, f), "utf8");
  const lines = src.split("\n");
  for (const lang of ["en", "kl"]) {
    const start = lines.findIndex((l) => l === `  ${lang}: {`);
    if (start < 0) {
      bad.push(`${f}: no ${lang} block`);
      continue;
    }
    // The block ends at the first line that closes it at the same indentation.
    let end = lines.findIndex((l, i) => i > start && /^  },?$/.test(l));
    if (end < 0) end = lines.length;
    for (let i = start + 1; i < end; i++) {
      if (/[æøåÆØÅ]/.test(lines[i])) bad.push(`${f}:${i + 1} (${lang}): ${lines[i].trim()}`);
    }
  }
}
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
console.log("i18n: English and Greenlandic have no Danish letters");
