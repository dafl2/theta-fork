/**
 * Writes modules/theta-calls/ios/Resources/CallStrings.json from
 * src/i18n/messages/callsNative.ts (R4): { da, en, kl }, keys sorted, with
 * klPending applied as `defineMessages` does. `--check` exits 1 when the
 * committed file differs. From mobile/:
 *
 *   node scripts/gen-call-strings.cjs [--check]
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const Module = require("module");
const ts = require(path.resolve("node_modules/typescript"));

const out = fs.mkdtempSync(path.join(os.tmpdir(), "gen-call-strings-"));
process.on("exit", () => fs.rmSync(out, { recursive: true, force: true }));

/** Transpile `file` (CommonJS) and load it; `map` answers relative requires with other loaded files. */
function load(file, map = {}) {
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const target = path.join(out, `${Object.keys(require.cache).length}-${path.basename(file).replace(/\.ts$/, ".js")}`);
  fs.writeFileSync(target, js);
  const orig = Module._load;
  Module._load = function (request, ...rest) {
    if (request in map) return map[request];
    return orig.call(this, request, ...rest);
  };
  try {
    return require(target);
  } finally {
    Module._load = orig;
  }
}

const core = load("src/i18n/core.ts", { "./capture": { tagForCapture: (m) => m } });
const messages = load("src/i18n/messages/callsNative.ts", { "../core": core }).default;

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
const json = JSON.stringify({ da: sorted(messages.da), en: sorted(messages.en), kl: sorted(messages.kl) }, null, 2) + "\n";
const file = path.resolve("modules/theta-calls/ios/Resources/CallStrings.json");

if (process.argv.includes("--check")) {
  if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== json) {
    console.error("CallStrings.json is out of date: run node scripts/gen-call-strings.cjs");
    process.exit(1);
  }
} else {
  fs.writeFileSync(file, json);
}
