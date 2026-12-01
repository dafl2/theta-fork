/**
 * What the cold-start snapshot keeps (src/cachePolicy.ts): the feed's first
 * page, a thread's start without placeholders. Plain asserts; run from mobile/:
 *
 *   node scripts/check-cache.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-cache-"));
const js = ts.transpileModule(fs.readFileSync("src/cachePolicy.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync(path.join(out, "cachePolicy.js"), js);
const c = require(path.join(out, "cachePolicy.js"));
const eq = (a, b) => assert.deepStrictEqual(a, b);

// Which keys.
eq([["feed"], ["group", "haven"], ["post", "detail", 5], ["post", "comments", 5], [c.FEED_PROMPTS_KEY, "profile", 1], ["dm", "conversations"], ["user", 7]].map(c.kept), [true, true, true, true, true, true, true]);
// An admin's dry runs and searches under a group's key (TreeScreens): not kept, so they never push a group out.
eq([["group", "haven", "audience-preview"], ["group", "haven", "move-preview", null, "public_group"], ["group", "haven", "move-targets", ""]].map(c.kept), [false, false, false]);
eq([["group", "haven", "posts"], ["group", "haven", "members"]].map(c.kept), [true, true]);
eq([["dm", "conversations", "all"], ["dm", "conversation", 3], ["post", "linkPreview", "x"], ["comments", "members", 1, "a"], ["post", "reactors", 5]].map(c.kept), [false, false, false, false, false]);

// A thread's cards' posts (OSO-1610) are not a query of the snapshot's: they ride in the kept messages.
eq(c.kept(["dm", "cards", 3]), false);

// The feed (any infinite query): its first page only.
eq(c.trimForDisk(["feed"], { pages: [[1], [2], [3]], pageParams: [null, "b", "c"] }), { pages: [[1]], pageParams: [null] });
eq(c.trimForDisk(["group", "haven", "posts"], { pages: [[1], [2]], pageParams: [null, "b"] }), { pages: [[1]], pageParams: [null] });
// A plain document as it is.
eq(c.trimForDisk(["group", "haven"], { id: 7, name: "Haven" }), { id: 7, name: "Haven" });

// A thread: never a placeholder, and only its start.
eq(c.trimForDisk(["post", "comments", 5], [{ id: 1 }, { id: -1700000000000 }, { id: 2 }]), [{ id: 1 }, { id: 2 }]);
eq(c.trimForDisk(["post", "comments", 5], Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }))).length, c.THREAD_ROWS);

// The inbox: its top only.
eq(c.trimForDisk(["dm", "conversations"], Array.from({ length: 50 }, (_, i) => ({ id: i + 1 }))).length, c.INBOX_ROWS);

console.log("cache: all assertions passed");
