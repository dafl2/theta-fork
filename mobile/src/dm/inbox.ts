import type { Conversation, Envelope } from "./types";

/**
 * The inbox's paging, pure, so scripts/check-inbox.cjs runs it under plain
 * node (OSO-1280).
 *
 * THE LIST IS ONE ARRAY THAT GROWS: the poll reads the first page, and
 * scrolling to the end appends the next. `withHead` is the poll's half: a
 * fresh first page in front of the older rows already loaded, minus any the
 * head now holds (a conversation with a new message moves to the top). Back
 * to the head alone when nothing comes after it, when where the loaded rows
 * end is not known (`next` undefined: a list from the cold-start snapshot, or
 * the first read), or when the head no longer reaches anything loaded (more
 * than a page of activity at once): older rows behind a gap would be a lie.
 * The notification list's `mergeHead` (src/notifications/rows.ts), for a list
 * that is not cached in pages.
 *
 * `headNext` is the cursor after the head; `next` the one after the loaded
 * rows. Returns the rows and where the next page starts (null: nowhere).
 */
export function withHead(
  loaded: Conversation[] | undefined,
  head: Conversation[],
  headNext: string | null,
  next: string | null | undefined,
): { rows: Conversation[]; next: string | null } {
  const alone = { rows: head, next: headNext };
  const last = head.at(-1);
  if (!loaded || !last || !headNext || next === undefined || !loaded.some((c) => c.id === last.id)) return alone;
  const inHead = new Set(head.map((c) => c.id));
  const older = loaded.filter(
    (c) => !inHead.has(c.id) && (c.lastMessageAt < last.lastMessageAt || (c.lastMessageAt === last.lastMessageAt && c.id < last.id)),
  );
  return older.length ? { rows: [...head, ...older], next } : alone;
}

/** The next page, after the loaded rows: what is not there yet, in the server's order. */
export function withOlder(loaded: Conversation[] | undefined, older: Conversation[]): Conversation[] | undefined {
  if (!loaded) return loaded;
  const ids = new Set(loaded.map((c) => c.id));
  return [...loaded, ...older.filter((c) => !ids.has(c.id))];
}

/**
 * EACH LIST'S PAGING, OUTSIDE ANY SCREEN: the poll's `ifChanged` state and
 * where the next page starts (null: nowhere; absent: not known), by the list's
 * query key. It belongs to the cached list, not to a screen: Anmodninger is a
 * second screen on the inbox while Beskeder stays mounted, and with a copy each
 * the one that knew less collapsed the shared list, or the other then paged on
 * from where it no longer ended (OSO-1280 review). Forgotten with the cache on
 * sign-out (`forgetEverything`).
 */
type Paging = { state?: string; next?: string | null };
const paging = new Map<string, Paging>();
export const pagingOf = (list: string): Paging => paging.get(list) ?? {};
export const forgetInboxPaging = () => paging.clear();

type Listed = Pick<Envelope<Conversation[] | null>, "data" | "page" | "meta">;
type Cache = { get: () => Conversation[] | undefined; set: (rows: Conversation[]) => void };
const nextOf = (res: Listed) => (res.page?.hasMore ? (res.page.nextCursor ?? null) : null);

/**
 * The poll: the first page, merged in front of what is loaded. The list is
 * read again AFTER the answer — a next page may have landed while it was on
 * its way, and the copy from before would drop it (OSO-1280 review). A poll
 * cancelled meanwhile (a refetch, an invalidation, sign-out) has its rows
 * thrown away by the query, so it must not move the paging either.
 */
export async function pollHead(list: string, cache: Cache, fetch: (ifChanged?: string) => Promise<Listed>, signal?: AbortSignal): Promise<Conversation[]> {
  const sent = cache.get() ? pagingOf(list).state : undefined;
  const res = await fetch(sent);
  if (signal?.aborted) return cache.get() ?? [];
  const loaded = cache.get();
  if (res.meta.unchanged) {
    if (loaded) return loaded;
    // Emptied while on its way (signed out): the next read is a whole one.
    paging.delete(list);
    return [];
  }
  const { rows, next } = withHead(loaded, res.data ?? [], nextOf(res), pagingOf(list).next);
  paging.set(list, { state: res.meta.state, next });
  return rows;
}

/**
 * The next page, appended — unless the list moved while it was on its way (a
 * poll that put the head alone back, another screen's page): then it may no
 * longer follow the loaded rows, and is dropped. The end of the list asks
 * again only once the list grows, so when it did not (a poll put the head
 * back), this asks once more from where the list now ends.
 */
export async function readNext(list: string, cache: Cache, fetch: (cursor: string) => Promise<Listed>, again = true): Promise<void> {
  const cursor = pagingOf(list).next;
  if (!cursor) return;
  const before = cache.get()?.length ?? 0;
  const res = await fetch(cursor);
  if (pagingOf(list).next !== cursor) {
    if (again && (cache.get()?.length ?? 0) <= before) return readNext(list, cache, fetch, false);
    return;
  }
  const rows = withOlder(cache.get(), res.data ?? []);
  if (!rows) return;
  paging.set(list, { ...pagingOf(list), next: nextOf(res) });
  cache.set(rows);
}
