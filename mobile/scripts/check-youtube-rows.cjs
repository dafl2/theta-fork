/**
 * Several YouTube links in one post or comment (OSO-1520): one player and a
 * row for each other video, the one in the player marked, five rows and then
 * "Vis N mere". The logic is the web's next-app/lib/youtubeRows.ts, which
 * `YouTubeList` in src/post/Media.tsx draws. Plain asserts; run from mobile/:
 *
 *   node scripts/check-youtube-rows.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));

const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-youtube-rows-"));
process.on("exit", () => fs.rmSync(out, { recursive: true, force: true }));
const js = ts.transpileModule(fs.readFileSync("../next-app/lib/youtubeRows.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
fs.writeFileSync(path.join(out, "youtubeRows.js"), js);
const { youtubeRows, YOUTUBE_ROWS_FOLD } = require(path.join(out, "youtubeRows.js"));

const ids = (n) => Array.from({ length: n }, (_, i) => `v${i}`);
/** The rows as short strings, the one in the player starred: `v1`, `*v2`. */
const show = (r) => r.rows.map((x) => `${x.playing ? "*" : ""}${x.id}`);

assert.strictEqual(YOUTUBE_ROWS_FOLD, 5);

// One link: a player and no list. The same link twice is one link.
let r = youtubeRows(ids(1), null, false);
assert.deepStrictEqual([r.player, show(r), r.more], ["v0", [], 0]);
r = youtubeRows(["v0", "v0"], null, false);
assert.deepStrictEqual([r.player, show(r), r.more], ["v0", [], 0]);

// Two links: the first plays, the second is a row, nothing marked.
r = youtubeRows(ids(2), null, false);
assert.deepStrictEqual([r.player, show(r), r.more], ["v0", ["v1"], 0]);

// Seven links: six rows, five shown and "Vis 1 mere"; eight: "Vis 2 mere".
r = youtubeRows(ids(7), null, false);
assert.deepStrictEqual([show(r), r.more], [["v1", "v2", "v3", "v4", "v5"], 1]);
r = youtubeRows(ids(8), null, false);
assert.strictEqual(r.more, 2);
r = youtubeRows(ids(8), null, true);
assert.deepStrictEqual([show(r).length, r.more], [7, 0]);

// A tapped row plays in the player and is marked; the first video gets its row back on top.
r = youtubeRows(ids(3), "v2", false);
assert.deepStrictEqual([r.player, show(r)], ["v2", ["v0", "v1", "*v2"]]);
r = youtubeRows(ids(3), "v0", false);
assert.deepStrictEqual([r.player, show(r)], ["v0", ["*v0", "v1", "v2"]]);

// The fifth row tapped: the first's row pushes it to sixth, and it still shows.
r = youtubeRows(ids(8), "v5", false);
assert.deepStrictEqual([show(r), r.more], [["v0", "v1", "v2", "v3", "v4", "*v5"], 2]);

// A pick never folds a row away: seven links, v3 tapped, v5 still shows;
// then v5 and then v0 tapped, the list stays six long.
r = youtubeRows(ids(7), "v3", false);
assert.deepStrictEqual([show(r), r.more], [["v0", "v1", "v2", "*v3", "v4", "v5"], 1]);
assert.strictEqual(youtubeRows(ids(7), "v5", false).rows.length, 6);
assert.strictEqual(youtubeRows(ids(7), "v0", false).rows.length, 6);

// `chosen` is a real pick only: none, or one edited away, does not start the player.
assert.strictEqual(youtubeRows(ids(3), null, false).chosen, false);
assert.strictEqual(youtubeRows(ids(3), "gone", false).chosen, false);
assert.strictEqual(youtubeRows(ids(3), "v1", false).chosen, true);

// A pick the body no longer has (edited away) is no pick.
r = youtubeRows(ids(3), "gone", false);
assert.deepStrictEqual([r.player, show(r)], ["v0", ["v1", "v2"]]);

console.log("check-youtube-rows: ok");
