/**
 * The feed's "nye opslag" rule (src/feedOrder.ts): created after the list was
 * taken is new; an old post bumped up by a comment is not. Run from mobile/:
 *
 *   node scripts/check-feed-order.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-feed-order-"));
const js = ts.transpileModule(fs.readFileSync("src/feedOrder.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync(path.join(out, "feedOrder.js"), js);
const f = require(path.join(out, "feedOrder.js"));
const eq = (a, b) => assert.deepStrictEqual(a, b);

const at = (h) => new Date(Date.UTC(2026, 8, 24, h)).toISOString();
const entry = (id, created, sorted = created) => ({ sortedAt: sorted, post: { id, createdAt: created } });

// Showing posts 1 and 2: taken at its newest row, 11:00.
const list = [entry(1, at(11)), entry(2, at(10))];
const frozenAt = f.freezeInstant(list);
eq(frozenAt, Date.parse(at(11)));
// Bumped rows count: a thread sorted by its last comment still dates the list.
eq(f.freezeInstant([entry(3, at(1), at(13))]), Date.parse(at(13)));

const shown = new Set([1, 2]);
// A post written after the list was taken: new.
eq(f.newPostCount([entry(9, at(13)), ...list], shown, frozenAt), 1);
// An OLD post bumped to the top by a new comment (sortedAt = bumpedAt): not new.
eq(f.newPostCount([entry(5, at(8), at(13)), ...list], shown, frozenAt), 0);
// Both: only the new one.
eq(f.newPostCount([entry(9, at(13)), entry(5, at(8), at(13)), ...list], shown, frozenAt), 1);
// Already on screen: never new.
eq(f.newPostCount([entry(1, at(11), at(14))], shown, frozenAt), 0);

console.log("feed order: all assertions passed");
