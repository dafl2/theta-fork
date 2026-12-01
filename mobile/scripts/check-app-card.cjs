/**
 * A connected app's card under a post (src/post/appCard.ts) against the web's
 * components/interop/AppCard.tsx: which card wins, the tone and button maps,
 * and what a press says afterwards. Plain asserts; run from mobile/:
 *
 *   node scripts/check-app-card.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-app-card-"));
const js = ts.transpileModule(fs.readFileSync("src/post/appCard.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync(path.join(out, "appCard.js"), js);
const a = require(path.join(out, "appCard.js"));
const eq = (x, y) => assert.deepStrictEqual(x, y);

// The newer card wins: the answer to a press, until the feed brings a later one.
const at = (iso, title) => ({ title, updatedAt: iso });
const server = at("2026-10-26T10:00:00.000Z", "server");
eq(a.newerCard(null, server), server);
eq(a.newerCard(at("2026-10-26T10:00:05.000Z", "local"), server).title, "local"); // local newer
eq(a.newerCard(at("2026-10-26T10:00:00.000Z", "local"), server).title, "local"); // equal: the press's answer stays
eq(a.newerCard(at("2026-10-26T09:59:59.000Z", "local"), server).title, "server"); // older: the feed's is later
// The same instant written two ways is the same instant.
eq(a.newerCard(at("2026-10-26T12:00:00+02:00", "local"), server).title, "local");

// Every tone and button style the contract has, onto the app's own.
const tones = ["neutral", "info", "success", "warning", "danger"];
eq(Object.keys(a.TONE).sort(), [...tones].sort());
for (const k of tones) assert.ok(typeof a.TONE[k] === "string" && a.TONE[k], `TONE.${k}`);
eq(a.TONE, { neutral: "plain", info: "primary", success: "green", warning: "warn", danger: "danger" });
const variants = ["primary", "secondary", "danger"];
eq(Object.keys(a.VARIANT).sort(), [...variants].sort());
for (const k of variants) assert.ok(typeof a.VARIANT[k] === "string" && a.VARIANT[k], `VARIANT.${k}`);
eq(a.VARIANT, { primary: "primary", secondary: "secondary", danger: "destructive" });

// What a press says: the app's message, else "Udført"; a refusal's sentence,
// else, as the web: that the app did not answer (502, no network), or the
// generic "Det lykkedes ikke" for any other failure.
const t = { done: "Udført", failed: "Det lykkedes ikke. Prøv igen.", unavailable: (app) => `${app} svarede ikke. Prøv igen.` };
eq(a.pressOutcome({ ok: true, message: "Godkendt. Tak!" }, t, "Vores DN"), { kind: "success", text: "Godkendt. Tak!" });
eq(a.pressOutcome({ ok: true }, t, "Vores DN"), { kind: "success", text: "Udført" });
eq(a.pressOutcome({ ok: true, message: null }, t, "Vores DN"), { kind: "success", text: "Udført" });
eq(a.pressOutcome({ ok: true, message: "  " }, t, "Vores DN"), { kind: "success", text: "Udført" });
eq(a.pressOutcome({ ok: false, status: 409, message: "Allerede godkendt af Anna." }, t, "Vores DN"), { kind: "error", text: "Allerede godkendt af Anna." });
eq(a.pressOutcome({ ok: false, status: 502 }, t, "Vores DN"), { kind: "error", text: "Vores DN svarede ikke. Prøv igen." });
// The server's own 502 sentence ("… er slået fra lige nu.") is the better one when it came.
eq(a.pressOutcome({ ok: false, status: 502, message: "Vores DN er slået fra lige nu." }, t, "Vores DN"), { kind: "error", text: "Vores DN er slået fra lige nu." });
// No network (status 0): the app did not answer.
eq(a.pressOutcome({ ok: false, status: 0 }, t, "Vores DN"), { kind: "error", text: "Vores DN svarede ikke. Prøv igen." });

// Any other failure without a sentence is the web's generic one, not "svarede ikke".
eq(a.pressOutcome({ ok: false, status: 409 }, t, "Vores DN"), { kind: "error", text: "Det lykkedes ikke. Prøv igen." });
eq(a.pressOutcome({ ok: false, status: 500, message: "" }, t, "Vores DN"), { kind: "error", text: "Det lykkedes ikke. Prøv igen." });
eq(a.pressOutcome({ ok: false, status: 404 }, t, "Vores DN"), { kind: "error", text: "Det lykkedes ikke. Prøv igen." });

console.log("app card: all assertions passed");
