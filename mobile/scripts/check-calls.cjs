/**
 * Calls on iOS (OSO-1657), the checks that need no device: the experiment
 * gate (src/experiments/calls/available.ts) and the config plugin's pure
 * helpers (modules/theta-calls/app.plugin.js). Later tasks append here.
 * Plain asserts; run from mobile/:
 *
 *   node scripts/check-calls.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const Module = require("module");
const ts = require(path.resolve("node_modules/typescript"));

const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-calls-"));
process.on("exit", () => fs.rmSync(out, { recursive: true, force: true }));

/** Transpile one TS file to CommonJS and load it, with `stubs` answering named requires. */
function load(file, stubs = {}) {
  const js = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const target = path.join(out, path.basename(file).replace(/\.ts$/, ".js"));
  fs.writeFileSync(target, js);
  const orig = Module._load;
  Module._load = function (request, ...rest) {
    if (request in stubs) return stubs[request];
    return orig.call(this, request, ...rest);
  };
  delete require.cache[target];
  try {
    return require(target);
  } finally {
    Module._load = orig;
  }
}

let n = 0;
const pending = [];
function test(name, fn) {
  const done = () => {
    n++;
    console.log(`ok - ${name}`);
  };
  const r = fn();
  if (r && typeof r.then === "function") pending.push(r.then(done));
  else done();
}

const { callsAvailable, callsOn } = load("src/experiments/calls/available.ts", {
  "../../../modules/theta-calls": { default: null },
});
const me = (enabled) => ({ enabledExperiments: enabled });
const mod = (caps) => ({ callCapabilities: () => caps });

test('callsAvailable is false with a null module', () => {
  assert.strictEqual(callsAvailable(me(["calls"]), null), false);
});
test('callsAvailable is false without "calls" in enabledExperiments', () => {
  assert.strictEqual(callsAvailable(me(["news"]), mod(["calls"])), false);
  assert.strictEqual(callsAvailable(null, mod(["calls"])), false);
  assert.strictEqual(callsOn(me(undefined)), false);
});
test("callsAvailable is false when the module does not say calls", () => {
  assert.strictEqual(callsAvailable(me(["calls"]), mod([])), false);
});
test("callsAvailable is true with the module saying calls and the experiment on", () => {
  assert.strictEqual(callsAvailable(me(["calls"]), mod(["calls"])), true);
});

const API = "https://theta.example.test/api/v1";
const { sessionFor, voipBody, callRefusal } = load("src/experiments/calls/bridge.ts", {
  "../../auth/http": { API_BASE: API },
  "./available": { callsOn },
});
const signedIn = { status: "signedIn", token: "tok", me: me(["calls"]) };

test("sessionFor is null when signed out", () => {
  assert.strictEqual(sessionFor({ status: "signedOut" }, me(["calls"]), "da", true), null);
  assert.strictEqual(sessionFor({ status: "loading" }, me(["calls"]), "da", true), null);
  assert.strictEqual(sessionFor({ status: "offline" }, me(["calls"]), "da", true), null);
});
test("sessionFor is null without the calls experiment", () => {
  assert.strictEqual(sessionFor(signedIn, me(["news"]), "da", true), null);
  assert.strictEqual(sessionFor(signedIn, null, "da", true), null);
});
test("sessionFor carries API_BASE, the account locale and haptics", () => {
  assert.deepStrictEqual(sessionFor(signedIn, me(["calls"]), "en", false), { token: "tok", apiBase: API, locale: "en", haptics: false });
});
test("voipBody omits bundleId when unknown", () => {
  const body = voipBody({ token: "ab12", env: "production" }, null);
  assert.deepStrictEqual(body, { kind: "voip", deviceToken: "ab12", env: "production" });
  assert.ok(!("bundleId" in body));
  assert.deepStrictEqual(voipBody({ token: "ab12", env: "production" }, "dk.theta.app.dev").bundleId, "dk.theta.app.dev");
});
test("voipBody passes env through", () => {
  assert.strictEqual(voipBody({ token: "ab12", env: "sandbox" }, "dk.theta.app").env, "sandbox");
  assert.strictEqual(voipBody({ token: "ab12", env: "production" }, "dk.theta.app").env, "production");
});

test("callRefusal reads the native rejection's code", () => {
  assert.strictEqual(callRefusal(Object.assign(new Error("ThetaCalls: alreadyInCall"), { code: "alreadyInCall" })), "alreadyInCall");
  assert.strictEqual(callRefusal(Object.assign(new Error("x"), { code: "ERR_UNKNOWN" })), null);
  assert.strictEqual(callRefusal(new Error("x")), null);
  assert.strictEqual(callRefusal(null), null);
});

const secureStore = (getItemAsync) => ({ "expo-secure-store": { getItemAsync } });
test("a session the keychain refuses to read (locked) is unreadable, not signed out", async () => {
  const { readStoredSession } = load("src/auth/storedSession.ts", secureStore(() => Promise.reject(new Error("locked"))));
  assert.deepStrictEqual(await readStoredSession("theta.session"), { status: "unreadable" });
});
test("no stored session is none; a stored one is found", async () => {
  const none = load("src/auth/storedSession.ts", secureStore(() => Promise.resolve(null)));
  assert.deepStrictEqual(await none.readStoredSession("k"), { status: "none" });
  const found = load("src/auth/storedSession.ts", secureStore(() => Promise.resolve("tok")));
  assert.deepStrictEqual(await found.readStoredSession("k"), { status: "found", token: "tok" });
});

const { afterRead, LOCKED_RETRIES } = load("src/auth/storedSession.ts", secureStore(() => Promise.resolve(null)));
const unreadable = { status: "unreadable" };
test("a read error in the foreground signs out", () => {
  assert.strictEqual(afterRead(unreadable, { os: "ios", appState: "active", retries: 0 }), "signedOut");
  assert.strictEqual(afterRead(unreadable, { os: "android", appState: "background", retries: 0 }), "signedOut");
});
test("a read error in an iOS background launch waits, then a good read goes on signed in", () => {
  assert.strictEqual(afterRead(unreadable, { os: "ios", appState: "background", retries: 0 }), "wait");
  assert.strictEqual(afterRead({ status: "found", token: "tok" }, { os: "ios", appState: "active", retries: 1 }), "continue");
  assert.strictEqual(afterRead({ status: "none" }, { os: "ios", appState: "background", retries: 0 }), "signedOut");
});
test("past the cap a background read error signs out", () => {
  assert.strictEqual(afterRead(unreadable, { os: "ios", appState: "background", retries: LOCKED_RETRIES - 1 }), "wait");
  assert.strictEqual(afterRead(unreadable, { os: "ios", appState: "background", retries: LOCKED_RETRIES }), "signedOut");
});

const plugin = require(path.resolve("modules/theta-calls/app.plugin.js"));
test("addBackgroundModes adds voip and audio once and keeps remote-notification", () => {
  const once = plugin.addBackgroundModes({ UIBackgroundModes: ["remote-notification"], Other: 1 });
  assert.deepStrictEqual([...once.UIBackgroundModes].sort(), ["audio", "remote-notification", "voip"]);
  assert.strictEqual(once.Other, 1);
  const twice = plugin.addBackgroundModes(once);
  assert.deepStrictEqual(twice.UIBackgroundModes, once.UIBackgroundModes);
  assert.deepStrictEqual([...plugin.addBackgroundModes({}).UIBackgroundModes].sort(), ["audio", "voip"]);
});
test("addPodSources is idempotent and puts the CDN first", () => {
  const src = "platform :ios, '16.4'\ntarget 'X' do\nend\n";
  const once = plugin.addPodSources(src);
  const lines = once.split("\n");
  assert.strictEqual(lines[0], "source 'https://cdn.cocoapods.org/'");
  assert.strictEqual(lines[1], "source 'https://github.com/livekit/podspecs.git'");
  assert.strictEqual(plugin.addPodSources(once), once);
  assert.ok(once.endsWith(src));
});

test("strings JSON is up to date", () => {
  const r = require("child_process").spawnSync(process.execPath, ["scripts/gen-call-strings.cjs", "--check"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

test("every native string the Swift asks for is in CallStrings.json", () => {
  const json = JSON.parse(fs.readFileSync("modules/theta-calls/ios/Resources/CallStrings.json", "utf8"));
  const swift = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? swift(path.join(dir, e.name)) : e.name.endsWith(".swift") ? [path.join(dir, e.name)] : [],
    );
  const used = new Set();
  for (const file of swift("modules/theta-calls/ios")) {
    // Every quoted key inside a `strings(…)` call, ternaries included.
    for (const call of fs.readFileSync(file, "utf8").matchAll(/strings\(([^()]*)\)/g)) {
      for (const m of call[1].matchAll(/"([A-Za-z]+)"/g)) used.add(m[1]);
    }
  }
  // The status line asks by `StatusKey.rawValue`.
  const machine = fs.readFileSync("modules/theta-calls/ios/Core/CallMachine.swift", "utf8");
  const statusCases = /enum StatusKey: String \{([^}]*)\}/.exec(machine)[1];
  for (const k of statusCases.replace(/case/g, "").split(/[\s,]+/).filter(Boolean)) used.add(k);
  assert.ok(used.size > 20, `only ${used.size} keys found`);
  for (const locale of ["da", "en", "kl"]) {
    const missing = [...used].filter((k) => !(k in json[locale]));
    assert.deepStrictEqual(missing, [], `${locale} lacks ${missing.join(", ")}`);
  }
});

test("call tones are up to date", () => {
  const r = require("child_process").spawnSync(process.execPath, ["scripts/gen-call-tones.cjs", "--check"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

Promise.all(pending).then(
  () => console.log(`${n} checks passed`),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
