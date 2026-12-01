/**
 * The inbox's paging (src/dm/inbox.ts, OSO-1280): the poll's fresh first page
 * in front of the older rows already loaded, and the next page after them. No
 * test runner in mobile/, so plain asserts; run from mobile/:
 *
 *   node scripts/check-inbox.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-inbox-"));
const js = ts.transpileModule(fs.readFileSync("src/dm/inbox.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
fs.writeFileSync(path.join(out, "inbox.js"), js);
const { withHead, withOlder, pollHead, readNext, pagingOf, forgetInboxPaging } = require(path.join(out, "inbox.js"));
const eq = (a, b) => assert.deepStrictEqual(a, b);

// A conversation whose last message is `min` minutes after a fixed start.
const c = (id, min) => ({ id, lastMessageAt: new Date(Date.UTC(2026, 10, 2, 10, min)).toISOString() });
const ids = (r) => r.rows.map((x) => x.id);

// Four loaded: the head [9, 8] and an older page [7, 6], ending at cursor "p3".
const loaded = [c(9, 40), c(8, 30), c(7, 20), c(6, 10)];

// The same head again: the older page stays, and so does where it ends.
eq(ids(withHead(loaded, [c(9, 40), c(8, 30)], "p2", "p3")), [9, 8, 7, 6]);
eq(withHead(loaded, [c(9, 40), c(8, 30)], "p2", "p3").next, "p3");

// 7 got a message: it moves to the top, and is not kept again further down.
eq(ids(withHead(loaded, [c(7, 50), c(9, 40)], "p2", "p3")), [7, 9, 8, 6]);

// Nothing after the head: the whole inbox is the head.
eq(withHead(loaded, [c(9, 40), c(8, 30)], null, "p3"), { rows: [c(9, 40), c(8, 30)], next: null });

// Where the loaded rows end is not known (the cold-start snapshot): the head alone.
eq(withHead(loaded, [c(9, 40), c(8, 30)], "p2", undefined), { rows: [c(9, 40), c(8, 30)], next: "p2" });

// More than a page arrived at once: the head no longer reaches anything loaded.
eq(withHead(loaded, [c(12, 70), c(11, 60)], "p2", "p3"), { rows: [c(12, 70), c(11, 60)], next: "p2" });

// Everything was loaded (next null) and stays so.
eq(withHead(loaded, [c(9, 40), c(8, 30)], "p2", null), { rows: loaded, next: null });

// Nothing loaded yet, or an empty head.
eq(withHead(undefined, [c(9, 40)], "p2", "p3"), { rows: [c(9, 40)], next: "p2" });
eq(withHead(loaded, [], null, "p3"), { rows: [], next: null });

// The next page: appended, without a row the list already holds.
eq(withOlder([c(9, 40), c(8, 30)], [c(8, 30), c(7, 20)]).map((x) => x.id), [9, 8, 7]);
eq(withOlder(undefined, [c(7, 20)]), undefined);

// --- The reads against each other (the review's races): a poll and the next
// page in flight at once, and two screens on one list. ---
const page = (rows, nextCursor, state = "s") => ({ data: rows, page: { hasMore: !!nextCursor, nextCursor }, meta: { state } });
const unchanged = (state) => ({ data: null, meta: { state, unchanged: true } });
const box = () => {
  let data;
  return { get: () => data, set: (rows) => (data = rows) };
};
// A fetch that answers when told to.
const held = () => {
  let answer;
  const fetch = () => new Promise((r) => (answer = r));
  return { fetch, answer: (res) => answer(res) };
};

// A read that never settles would end the process with nothing failed: say so.
let settled = false;
process.on("beforeExit", () => {
  if (!settled) {
    console.error("check-inbox: a read never settled");
    process.exit(1);
  }
});

(async () => {
  // (a) A poll answers "unchanged" after the next page landed: the page stays.
  const a = box();
  a.set(await pollHead("a", a, async () => page([c(9, 40), c(8, 30)], "p2", "s1")));
  const poll = held();
  const polled = pollHead("a", a, poll.fetch);
  await readNext("a", a, async () => page([c(7, 20), c(6, 10)], "p3"));
  poll.answer(unchanged("s1"));
  a.set(await polled);
  eq(a.get().map((x) => x.id), [9, 8, 7, 6]);
  eq(pagingOf("a").next, "p3");

  // ... and a CHANGED head after the next page landed: merged with it, not with the copy from before.
  const poll2 = held();
  const polled2 = pollHead("a", a, poll2.fetch);
  await readNext("a", a, async () => page([c(5, 5)], null));
  poll2.answer(page([c(6, 50), c(9, 40)], "p2", "s2"));
  a.set(await polled2);
  eq(a.get().map((x) => x.id), [6, 9, 8, 7, 5]);
  eq(pagingOf("a").next, null);

  // (b) A second screen on the same list knows what the first knows: its first read is conditional.
  let sent;
  await pollHead("a", a, async (ifChanged) => ((sent = ifChanged), unchanged(ifChanged)));
  eq(sent, "s2");
  eq(a.get().map((x) => x.id), [6, 9, 8, 7, 5]);

  // A next page that no longer follows the list (a poll put the head alone
  // back meanwhile) is dropped. The list did not grow by it, so the end of the
  // list would not ask again: the page is read once more from where it now ends.
  const b = box();
  b.set(await pollHead("b", b, async () => page([c(9, 40), c(8, 30)], "p2")));
  const first = held();
  const asked = [];
  const reading = readNext("b", b, (cursor) => (asked.push(cursor), asked.length === 1 ? first.fetch() : Promise.resolve(page([c(10, 55)], null))));
  b.set(await pollHead("b", b, async () => page([c(12, 70), c(11, 60)], "q2")));
  first.answer(page([c(7, 20)], "p3"));
  await reading;
  eq(asked, ["p2", "q2"]);
  eq(b.get().map((x) => x.id), [12, 11, 10]);
  eq(pagingOf("b").next, null);

  // A list that grew meanwhile (another screen's page) is not read again: its end asks.
  const d = box();
  d.set(await pollHead("d", d, async () => page([c(9, 40), c(8, 30)], "p2")));
  const slow = held();
  const asked2 = [];
  const reading2 = readNext("d", d, (cursor) => (asked2.push(cursor), slow.fetch()));
  await readNext("d", d, async () => page([c(7, 20)], "p3"));
  slow.answer(page([c(7, 20)], "p3"));
  await reading2;
  eq(asked2, ["p2"]);
  eq(d.get().map((x) => x.id), [9, 8, 7]);
  eq(pagingOf("d").next, "p3");

  // A cancelled poll (a refetch, an invalidation, sign-out) moves no paging:
  // the query throws its rows away, so its cursor must go with them.
  const e = box();
  e.set(await pollHead("e", e, async () => page([c(9, 40), c(8, 30)], "p2", "s1")));
  const cancelled = new AbortController();
  const late = held();
  const polling = pollHead("e", e, late.fetch, cancelled.signal);
  cancelled.abort();
  late.answer(page([c(12, 70), c(11, 60)], "x9", "old"));
  eq((await polling).map((x) => x.id), [9, 8]);
  eq(pagingOf("e"), { state: "s1", next: "p2" });

  // Signed out: every list's paging is forgotten.
  forgetInboxPaging();
  eq(pagingOf("a"), {});
  settled = true;
  console.log("check-inbox: ok");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
