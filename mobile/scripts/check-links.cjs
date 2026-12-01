/**
 * The post card's in-app link rule (src/post/links.ts) against the vectors
 * that would put a foreign site in the app's web screen. No test runner in
 * mobile/, so plain asserts; run from mobile/:
 *
 *   node scripts/check-links.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-links-"));
const js = ts.transpileModule(fs.readFileSync("src/post/links.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync(path.join(out, "links.js"), js);
const { ownPath, externalUrl } = require(path.join(out, "links.js"));
const BASE = "https://app.theta.dk";
const eq = (a, b) => assert.deepStrictEqual(a, b);

// In-app.
eq(ownPath("/grupper/haven", BASE), "/grupper/haven");
eq(ownPath("/grupper/haven/opslag/9?x=1#kommentar-4", BASE), "/grupper/haven/opslag/9?x=1#kommentar-4");
eq(ownPath("https://app.theta.dk/opslag/9", BASE), "/opslag/9");
eq(ownPath("HTTPS://APP.THETA.DK/opslag/9", BASE), "/opslag/9");
eq(ownPath("/", BASE), "/");

// Foreign, however it is spelled.
for (const evil of [
  "//evil.com/x",
  "/\\evil.com",
  "\\\\evil.com",
  "/\t/evil.com",
  "/\n/evil.com",
  "/\r\n/evil.com",
  "https://app.theta.dk//evil.com",
  "https://app.theta.dk/\\evil.com",
  "https://app.theta.dk.evil.com/",
  "https://evil.com/grupper/haven",
  "http://app.theta.dk/opslag/9",
  "https://app.theta.dk@evil.com/",
  "javascript:alert(1)",
  "data:text/html,<b>x</b>",
]) {
  eq([evil, ownPath(evil, BASE)], [evil, null]);
}

// Where the foreign ones go instead: the external browser, or nowhere.
eq(externalUrl("//evil.com/x", BASE), "https://evil.com/x");
eq(externalUrl("https://www.dr.dk/nyheder", BASE), "https://www.dr.dk/nyheder");
eq(externalUrl("javascript:alert(1)", BASE), null);

console.log("check-links: ok");
