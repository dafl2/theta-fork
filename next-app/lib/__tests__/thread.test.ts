import { describe, it, expect, beforeEach } from "vitest";
import type { Comment, PostComment } from "@theta/api-client";
import {
  __resetLocalComments,
  applyPendingLocal,
  pendingLocalCount,
  markThreadComplete,
  dropLocalComment,
  forgetThread,
  mergeSeed,
  placeInThread,
  rememberLocalComment,
  seedThread,
} from "../thread";

const ROOT = 8123;

function row(id: number, parentId: number | null, depth: number): Comment {
  return { id, parentId, depth, bodyHtml: `<p>#${id}</p>` } as unknown as Comment;
}

/** What the POST route actually answers: root of what was asked for. */
function created(id: number): Comment {
  return row(id, null, 0);
}

function previewRow(id: number, parentId: number | null): PostComment {
  return { id, parentId, bodyHtml: `<p>#${id}</p>` } as unknown as PostComment;
}

const ids = (thread: Comment[]) => thread.map((c) => c.id);
const shape = (thread: Comment[]) => thread.map((c) => [c.id, c.parentId, c.depth]);

beforeEach(__resetLocalComments);

describe("seedThread", () => {
  it("derives every depth in one pass", () => {
    const seeded = seedThread([
      previewRow(11, null),
      previewRow(12, 11),
      previewRow(13, 12),
      previewRow(14, null),
    ]);

    expect(shape(seeded)).toEqual([
      [11, null, 0],
      [12, 11, 1],
      [13, 12, 2],
      [14, null, 0],
    ]);
  });

  it("reads a reply whose parent did not make the cut as a root", () => {
    // `commentPreviewsFor` reports the nearest VISIBLE ancestor, so a reply
    // under a deleted comment arrives pointing further up — or, here, at a
    // comment the bounded preview left out.
    expect(shape(seedThread([previewRow(12, 11)]))).toEqual([[12, null, 0]]);
  });
});

describe("placeInThread", () => {
  const thread = [
    row(11, null, 0),
    row(12, 11, 1),
    row(13, 11, 1),
    row(14, null, 0),
  ];

  it("appends a top-level comment, where the next read will also put it", () => {
    const next = placeInThread(thread, created(15), ROOT, ROOT);
    expect(ids(next)).toEqual([11, 12, 13, 14, 15]);
    expect(next.at(-1)).toMatchObject({ parentId: null, depth: 0 });
  });

  it("puts a reply after everything already nested under its parent", () => {
    // The reply is to 11, which already has 12 and 13 under it — so it goes
    // after 13, not directly after 11, or the depth-first order would break.
    const next = placeInThread(thread, created(15), 11, ROOT);
    expect(shape(next)).toEqual([
      [11, null, 0],
      [12, 11, 1],
      [13, 11, 1],
      [15, 11, 1],
      [14, null, 0],
    ]);
  });

  it("nests under a reply, not under its branch's root", () => {
    const next = placeInThread(thread, created(15), 12, ROOT);
    expect(shape(next)).toEqual([
      [11, null, 0],
      [12, 11, 1],
      [15, 12, 2],
      [13, 11, 1],
      [14, null, 0],
    ]);
  });

  it("replaces rather than doubles a row a poll already delivered", () => {
    const polled = placeInThread(thread, created(15), 11, ROOT);
    const again = placeInThread(polled, created(15), 11, ROOT);
    expect(ids(again)).toEqual(ids(polled));
  });

  it("drops a reply whose parent this list does not carry", () => {
    // A bounded preview can omit the parent. The row belongs somewhere this
    // list cannot express; the next full read has both.
    expect(ids(placeInThread(thread, created(15), 999, ROOT))).toEqual([11, 12, 13, 14]);
  });
});

describe("applyPendingLocal", () => {
  const cached = [row(11, null, 0), row(12, 11, 1), row(-99, 11, 1)];

  it("puts a row the fetch does not know about back where it belongs", () => {
    // The 1 Hz poll starts a new fetch as soon as the last one settles, so a
    // response can land between a write's onMutate and its onSuccess. Without
    // this the placeholder blinks out mid-flight.
    rememberLocalComment(ROOT, -99);
    const fetched = [row(11, null, 0), row(12, 11, 1)];

    expect(ids(applyPendingLocal(fetched, cached, ROOT))).toEqual([11, 12, -99]);
  });

  it("stops protecting a row the fetch carries", () => {
    rememberLocalComment(ROOT, 13);
    const fetched = [row(11, null, 0), row(13, 11, 1)];

    expect(ids(applyPendingLocal(fetched, cached, ROOT))).toEqual([11, 13]);
    // Forgotten: the server has it, so a later snapshot may drop it again.
    expect(ids(applyPendingLocal(fetched, cached, ROOT))).toEqual([11, 13]);
  });
});

describe("forgetting a thread", () => {
  it("drops the ledger when the cache entry is evicted", () => {
    rememberLocalComment(ROOT, 13);
    forgetThread(ROOT);

    const cached = [...[row(11, null, 0)], row(13, 11, 1)];
    // Nothing is protected any more, so the snapshot is the authority again.
    expect(ids(mergeSeed(cached, [row(11, null, 0)], ROOT))).toEqual([11]);
  });

  it("drops one removed row without touching the rest", () => {
    rememberLocalComment(ROOT, 13);
    rememberLocalComment(ROOT, 14);
    dropLocalComment(ROOT, 13);

    const cached = [row(11, null, 0), row(13, 11, 1), row(14, null, 0)];
    expect(ids(mergeSeed(cached, [row(11, null, 0)], ROOT))).toEqual([11, 14]);
  });
});

describe("pendingLocalCount", () => {
  it("counts only the rows the wire has not counted yet", () => {
    const thread = [row(11, null, 0), row(12, 11, 1), row(-99, 11, 1)];
    rememberLocalComment(ROOT, -99);

    expect(pendingLocalCount(ROOT, thread)).toBe(1);
    // The number is meant to be ADDED TO THE WIRE'S COUNT, not to the list's:
    // these rows are already in the list, so `max(wire, list) + pending` counts
    // them twice on every short thread — one comment plus a reply of your own
    // reading "3 kommentarer" under two. `PostCard` adds it inside the max.
    const wire = 1;
    expect(Math.max(wire + pendingLocalCount(ROOT, thread), thread.length)).toBe(3);
    expect(thread.length).toBe(3);
  });

  it("is zero once the server has echoed everything", () => {
    expect(pendingLocalCount(ROOT, [row(11, null, 0)])).toBe(0);
  });
});

describe("mergeSeed", () => {
  const seed = [row(11, null, 0), row(12, 11, 1)];

  it("takes the snapshot when there is nothing local to protect", () => {
    const cached = [row(11, null, 0), row(12, 11, 1), row(13, 11, 1)];
    // 13 was not written here — it is a row the snapshot has since dropped,
    // and the snapshot is the authority on that.
    expect(ids(mergeSeed(cached, seed, ROOT))).toEqual([11, 12]);
  });

  it("carries a just-written reply across a snapshot too old to know it", () => {
    const cached = placeInThread(seed, created(13), 11, ROOT);
    rememberLocalComment(ROOT, 13);

    const merged = mergeSeed(cached, seed, ROOT);
    // Under its parent, not appended at the end: a reply must not jump to the
    // bottom of the thread and hop back one tick later.
    expect(shape(merged)).toEqual([
      [11, null, 0],
      [12, 11, 1],
      [13, 11, 1],
    ]);
  });

  it("never lets a bounded preview shorten a thread that was read whole", () => {
    // `PostCard.comments` is at most FEED_COMMENT_LIMIT rows. A 4-comment
    // thread the reader has opened must not snap back to the newest 2 on the
    // next feed tick.
    const whole = [...seed, row(13, 11, 1), row(14, null, 0)];
    markThreadComplete(ROOT);

    expect(ids(mergeSeed(whole, seed, ROOT))).toEqual([11, 12, 13, 14]);
  });

  it("takes the preview's fresher content but keeps the full read's shape", () => {
    const whole = [...seed, row(13, 11, 1)];
    markThreadComplete(ROOT);

    // The same comment as the snapshot sees it after a moderator hid its
    // parent: re-parented upwards, one level shallower. Taking that shape
    // would render it beside a parent that is still on screen.
    const reparented = { ...row(12, null, 0), bodyHtml: "<p>rettet</p>" } as Comment;
    const merged = mergeSeed(whole, [row(11, null, 0), reparented], ROOT);

    expect(shape(merged)).toEqual([
      [11, null, 0],
      [12, 11, 1],
      [13, 11, 1],
    ]);
    expect(merged[1]?.bodyHtml).toBe("<p>rettet</p>");
  });

  it("adds a row the preview has and the thread does not", () => {
    markThreadComplete(ROOT);
    const merged = mergeSeed(seed, [...seed, row(13, 11, 1)], ROOT);
    expect(ids(merged)).toEqual([11, 12, 13]);
  });

  it("forgets the mark when the cache entry is evicted", () => {
    markThreadComplete(ROOT);
    forgetThread(ROOT);

    const whole = [...seed, row(13, 11, 1)];
    // Collected and re-seeded from a preview: nothing here has been read in
    // full any more, so the snapshot is the authority again.
    expect(ids(mergeSeed(whole, seed, ROOT))).toEqual([11, 12]);
  });

  it("stops protecting a row once the server echoes it", () => {
    const cached = placeInThread(seed, created(13), 11, ROOT);
    rememberLocalComment(ROOT, 13);

    const echoed = [...seed, row(13, 11, 1)];
    expect(ids(mergeSeed(cached, echoed, ROOT))).toEqual([11, 12, 13]);
    // Forgotten — a later snapshot that drops it (deleted, hidden) is now
    // free to say so.
    expect(ids(mergeSeed(cached, seed, ROOT))).toEqual([11, 12]);
  });
});
