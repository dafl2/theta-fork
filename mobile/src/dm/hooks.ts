import { gateBlocksAdding } from "../verification/gate";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { forgetMessages, keepMessages, readMessages } from "../cache";
import type { Api } from "./api";
import { useAuthMaybe } from "../auth/AuthProvider";
import { ApiError } from "./transport";
import { isMuted } from "./format";
import { pagingOf, pollHead, readNext } from "./inbox";
import type { Attachment, Conversation, Message, MessageReaction } from "./types";
import type { AttachmentInput } from "./attachments";

export const ApiContext = createContext<Api | null>(null);

/**
 * Focused (the screen is on top of its stack AND its tab is the one on
 * screen — router focus covers both) AND the app is in front.
 */
export function useOnScreen(focused: boolean): boolean {
  const appActive = useAppActive();
  return focused && appActive;
}

/**
 * The dock's badges are `/me`'s, which polls every 15 s (OSO-1441). A list on
 * screen (Beskeder, Notifikationer) reads `/me` again on arriving, and
 * whenever its own poll changes `unread`, the number its badge counts (unread
 * rows), so the badge does not wait out its interval.
 */
export function useBadgeFollows(onScreen: boolean, unread: number | undefined) {
  const refreshMe = useAuthMaybe()?.refreshMe;
  const last = useRef(unread);
  useEffect(() => {
    if (onScreen) void refreshMe?.();
  }, [onScreen, refreshMe]);
  useEffect(() => {
    const before = last.current;
    last.current = unread;
    if (onScreen && before !== undefined && unread !== undefined && before !== unread) void refreshMe?.();
  }, [onScreen, unread, refreshMe]);
}

/**
 * ONE MESSAGE TO ONE PERSON, without opening the thread: into the one the two
 * of you have, or a new one (a request the other side accepts — the server's
 * gate). The Del sheet's "Send som besked" (OSO-930), as the web's `useMessagePerson`.
 */
export async function messagePerson(api: Api, userId: number, text: string): Promise<void> {
  const { conversationId } = (await api.messaging(userId)).data;
  if (conversationId != null) await api.send(conversationId, text);
  else await api.createConversation([userId], text);
}

export function useApi(): Api {
  const api = useContext(ApiContext);
  if (!api) throw new Error("ApiContext missing");
  return api;
}

export const isSignedOut = (e: unknown) => e instanceof ApiError && e.status === 401;

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => sub.remove();
  }, []);
  return active;
}

export const conversationsKey = ["dm", "conversations"] as const;
const DEFAULT_POLL_MS = 5000;

/**
 * The inbox (accepted + requests in one list, like the API), polled with
 * `ifChanged` while `enabled` — the list screen passes its focus. The shell
 * also invalidates it whenever /me's unread counts move (OSO-986), so the row
 * is there as soon as the dock's badge is.
 *
 * PAGED, AND STILL ONE ARRAY (OSO-1280). The poll reads the first page and
 * `loadMore` appends the next (`withHead`, `withOlder`), so the cache stays the
 * plain `Conversation[]` the patches, a thread's first frame, Ny besked's
 * suggestions and the cold-start snapshot all read. Ulæste and the name
 * search are the server's filters (`unreadOnly`, `q`): each its own list under
 * `conversationsKey`, the same shape, so a patch reaches it too.
 */
export function useConversations(focused: boolean, filter: { unreadOnly?: boolean; q?: string } = {}) {
  const api = useApi();
  const qc = useQueryClient();
  const onScreen = useOnScreen(focused);
  const unreadOnly = !!filter.unreadOnly;
  const q = filter.q?.trim() ?? "";
  const filtered = unreadOnly || q !== "";
  const key = useMemo(() => (filtered ? [...conversationsKey, "filter", unreadOnly, q] : conversationsKey), [filtered, unreadOnly, q]);
  const params = useMemo(() => ({ ...(unreadOnly ? { unreadOnly: "true" as const } : {}), ...(q ? { q } : {}) }), [unreadOnly, q]);
  // The list's paging is the list's, shared by every screen on it (`pagingOf`, dm/inbox.ts).
  const id = JSON.stringify(key);
  const pollMs = useRef(DEFAULT_POLL_MS);
  const [loadingMore, setLoadingMore] = useState(false);
  const cache = useMemo(
    () => ({ get: () => qc.getQueryData<Conversation[]>(key), set: (rows: Conversation[]) => void qc.setQueryData(key, rows) }),
    [qc, key],
  );
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      pollHead(
        id,
        cache,
        async (ifChanged) => {
          const res = await api.conversations({ ...params, ...(ifChanged ? { ifChanged } : {}) });
          if (res.meta.pollAfterMs) pollMs.current = res.meta.pollAfterMs;
          return res;
        },
        signal,
      ),
    // A new search or filter keeps the list on screen until its answer comes.
    placeholderData: keepPreviousData,
    refetchInterval: onScreen ? () => pollMs.current : false,
    retry: (n, e) => !isSignedOut(e) && n < 2,
  });
  // `/me`'s count: unread conversations, a muted one not among them.
  useBadgeFollows(onScreen, query.data?.filter((c) => !isMuted(c) && (c.unreadCount > 0 || c.hasUnseenActivity)).length);
  const loadMore = useCallback(async () => {
    if (!pagingOf(id).next || loadingMore) return;
    setLoadingMore(true);
    try {
      await readNext(id, cache, (cursor) => api.conversations({ ...params, cursor }));
    } catch {
      // Offline or failed: the next time the list reaches its end tries again.
    } finally {
      setLoadingMore(false);
    }
  }, [api, cache, id, params, loadingMore]);
  return { ...query, loadMore, loadingMore, hasMore: !!pagingOf(id).next };
}

/** `refetchMs`: poll — the group header's unread badge, which nothing else refreshes. */
export function useConversation(id: number, options: { refetchMs?: number } = {}) {
  const api = useApi();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["dm", "conversation", id],
    queryFn: async () => (await api.conversation(id)).data,
    enabled: id > 0,
    refetchInterval: options.refetchMs ?? false,
    // The row we came from is a good first frame — data, not a placeholder, so
    // it stays when the read fails (offline, OSO-1068); stale, so it is read at once.
    initialData: () =>
      qc.getQueriesData<Conversation[]>({ queryKey: conversationsKey }).flatMap(([, list]) => list ?? []).find((c) => c.id === id),
    initialDataUpdatedAt: 0,
  });
}

/** Patch one conversation in the cached inbox, e.g. after mark-read. */
export function usePatchConversation() {
  const qc = useQueryClient();
  return useCallback(
    (id: number, patch: Partial<Conversation> | null) => {
      // Every inbox list: the whole one and a search's or Ulæste's.
      qc.setQueriesData<Conversation[]>({ queryKey: conversationsKey }, (list) =>
        list && (patch === null ? list.filter((c) => c.id !== id) : list.map((c) => (c.id === id ? { ...c, ...patch } : c))),
      );
      qc.setQueryData<Conversation>(["dm", "conversation", id], (c) => (c && patch ? { ...c, ...patch } : c));
      // Gone from the inbox (left, declined, blocked): "Send besked" and Ny
      // besked must ask again which conversation there is with these people.
      if (patch === null) qc.invalidateQueries({ queryKey: ["dm", "messaging"] });
    },
    [qc],
  );
}

// ---------------------------------------------------------------------------
// A thread

const PAGE = 40;
/** The poll re-reads this many of the newest messages, so edits, deletions
    and other people's reactions in recent history arrive too. */
const WINDOW = 60;

export type PendingMessage = {
  tempId: string;
  body: string;
  replyTo: Message | null;
  /** What the write sends: the uploads, with each picture's description (OSO-1339). */
  attachments: AttachmentInput[];
  /** The attached pictures from the phone, drawn as the sent message draws them while it is on its way (OSO-1447). */
  previews: Attachment[];
  createdAt: string;
  failed: boolean;
};

type ThreadState = {
  messages: Message[];
  /** The server has answered the first read (or failed it) — kept messages may be on screen before. */
  loaded: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  error: unknown;
};

const byId = (a: Message, b: Message) => a.id - b.id;

/** The same message, to the letter: its media links too (signed alike for an hour, `sign-url.ts`). */
const sameMessage = (a: Message, b: Message) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The thread with `incoming` laid over it. A message that did not change keeps
 * its object, and the list its array when nothing did: a poll answers with the
 * whole window as soon as anything in it changes, and new objects for all of
 * it drew every bubble again — a stall of ~400 ms in a chat full of sound
 * clips, every few seconds (Thea, 2026-12-03).
 */
function merge(current: Message[], incoming: Message[]): Message[] {
  const map = new Map(current.map((m) => [m.id, m]));
  let changed = false;
  for (const m of incoming) {
    const old = map.get(m.id);
    if (old && sameMessage(old, m)) continue;
    map.set(m.id, m);
    changed = true;
  }
  if (!changed && map.size === current.length) return current;
  return [...map.values()].sort(byId);
}

/** The posts of a thread's cards (OSO-1610), as the server sent them: see `useThread`. */
const cardsKey = (conversationId: number) => ["dm", "cards", conversationId] as const;
/** The feed row's shape (`PostCard`), as a card's message embeds it. */
type CardPost = NonNullable<Message["post"]>;
const cardPosts = (rows: Message[]): CardPost[] => rows.flatMap((m) => (m.post ? [m.post] : []));

export function useThread(conversationId: number, focused: boolean) {
  const api = useApi();
  const qc = useQueryClient();
  const onScreen = useOnScreen(focused);
  // Opened before (src/cache.ts): its newest messages as last seen, at once — and without a network (OSO-1068).
  const [state, setState] = useState<ThreadState>(() => {
    const kept = readMessages<Message>(conversationId) ?? [];
    return { messages: kept, loaded: false, hasOlder: kept.length >= PAGE, loadingOlder: false, error: null };
  });
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = state.messages;

  /**
   * A CARD'S POST IS ALSO IN THE QUERY CACHE (OSO-1610), as a plain array of
   * the API's rows: that is where a reaction, an answer to an event and the
   * post screen's read mark are written (post/hooks.ts: the post is found by
   * its shape, in any query), and the thread's own messages are not there.
   * Each answer from the server puts its cards' posts in; the messages go out
   * with the cached post in place of the one they came with, so a card shows
   * what the reader just did, here or on the post's own page. A card whose
   * post is no longer there was hidden or deleted by the reader a moment ago
   * (`dropPostEverywhere`): it goes at once, before the poll says the same.
   */
  const { data: cards } = useQuery<CardPost[]>({
    queryKey: cardsKey(conversationId),
    // Never read from the server by itself (the thread's poll brings them): asked again, it is what it holds.
    queryFn: () => qc.getQueryData<CardPost[]>(cardsKey(conversationId)) ?? cardPosts(messagesRef.current),
    initialData: () => cardPosts(state.messages),
    staleTime: Infinity,
  });
  const keepCards = useCallback(
    (rows: Message[]) => {
      const fresh = cardPosts(rows);
      if (fresh.length === 0) return;
      const ids = new Set<number>(fresh.map((p) => p.id));
      qc.setQueryData<CardPost[]>(cardsKey(conversationId), (old = []) => [...old.filter((p) => !ids.has(p.id)), ...fresh]);
    },
    [qc, conversationId],
  );
  const messages = useMemo(() => {
    if (!state.messages.some((m) => m.post)) return state.messages;
    const live = new Map<number, CardPost>(cards.map((p) => [p.id, p]));
    return state.messages.flatMap((m) => {
      if (!m.post) return [m];
      const post = live.get(m.post.id);
      return post ? [post === m.post ? m : { ...m, post }] : [];
    });
  }, [state.messages, cards]);
  // The poll's window and its ifChanged state; a new anchor resets the state.
  const windowRef = useRef<{ anchor: number; state?: string }>({ anchor: 0 });
  const pollMs = useRef(3000);
  // When the thread was last read (answered or failed): the next poll is due
  // an interval after it. And the newest poll's number: an older one that
  // lands after it — one left in flight when the screen went away — is dropped.
  const readAt = useRef(0);
  const pollSeq = useRef(0);
  // Until the newest page has been read once, the poll reads it again instead:
  // the poll only reaches forward from what is already on screen.
  const read = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await api.messages(conversationId, { limit: PAGE });
      const rows = res.data ?? [];
      read.current = true;
      keepCards(rows);
      setState((s) => {
        // Kept messages a whole page behind (src/cache.ts): the page replaces
        // them, or the messages between would never be read.
        const last = s.messages[s.messages.length - 1];
        const behind = rows.length >= PAGE && !!last && rows.every((m) => m.id > last.id);
        return { ...s, messages: merge(behind ? [] : s.messages, rows), loaded: true, hasOlder: rows.length >= PAGE, error: null };
      });
    } catch (error) {
      // Not yours to read any more (removed, deleted): what was kept goes too.
      const refused = error instanceof ApiError && (error.status === 403 || error.status === 404);
      if (refused) forgetMessages(conversationId);
      setState((s) => ({ ...s, messages: refused ? [] : s.messages, loaded: true, error }));
    } finally {
      readAt.current = Date.now();
    }
  }, [api, conversationId, keepCards]);

  useEffect(() => {
    load();
  }, [load]);

  // Only what the server has answered: kept messages shown again are not new, and must still expire.
  // A card is kept with its post as last drawn: offline, it is the card (OSO-1610).
  useEffect(() => {
    if (state.loaded && !state.error && messages.length > 0) keepMessages(conversationId, messages);
  }, [conversationId, state.loaded, state.error, messages]);

  const poll = useCallback(async () => {
    const list = messagesRef.current;
    const anchorIndex = Math.max(0, list.length - WINDOW) - 1;
    const anchor = anchorIndex >= 0 ? list[anchorIndex].id : list.length ? list[0].id - 1 : 0;
    if (windowRef.current.anchor !== anchor) windowRef.current = { anchor };
    const seq = ++pollSeq.current;
    try {
      const res = await api.messages(conversationId, {
        after: anchor,
        limit: 100,
        ...(windowRef.current.state ? { ifChanged: windowRef.current.state } : {}),
      });
      if (seq !== pollSeq.current) return;
      if (res.meta.pollAfterMs) pollMs.current = res.meta.pollAfterMs;
      windowRef.current.state = res.meta.state;
      if (res.meta.unchanged || !res.data) {
        // An answer all the same: a failure before it is over.
        setState((s) => (s.error ? { ...s, error: null } : s));
        return;
      }
      const rows = res.data;
      keepCards(rows);
      setState((s) => {
        // A message inside the window that the server no longer returns was deleted.
        const returned = new Set(rows.map((m) => m.id));
        const complete = rows.length < 100;
        const kept = s.messages.filter((m) => m.id <= anchor || returned.has(m.id) || !complete);
        // Nothing changed: the array on screen stays, so nothing is drawn or stored again.
        const merged = merge(kept, rows);
        return { ...s, messages: merged === kept && kept.length === s.messages.length ? s.messages : merged, error: null };
      });
    } catch (error) {
      if (seq === pollSeq.current) setState((s) => ({ ...s, error }));
    } finally {
      if (seq === pollSeq.current) readAt.current = Date.now();
    }
  }, [api, conversationId, keepCards]);

  useEffect(() => {
    if (!onScreen || !state.loaded) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await (read.current ? poll() : load());
      if (!stopped) timer = setTimeout(tick, pollMs.current);
    };
    // Due an interval after the last read, so a thread come back to — from the
    // background, or a DM push opening it again — reads at once (OSO-986).
    timer = setTimeout(tick, Math.max(0, pollMs.current - (Date.now() - readAt.current)));
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [onScreen, state.loaded, poll, load]);

  const loadOlder = useCallback(async () => {
    const first = messagesRef.current[0];
    if (!first) return;
    setState((s) => (s.loadingOlder || !s.hasOlder ? s : { ...s, loadingOlder: true }));
    try {
      const res = await api.messages(conversationId, { before: first.id, limit: PAGE });
      const rows = res.data ?? [];
      keepCards(rows);
      setState((s) => ({ ...s, messages: merge(s.messages, rows), hasOlder: rows.length >= PAGE, loadingOlder: false }));
    } catch {
      setState((s) => ({ ...s, loadingOlder: false }));
    }
  }, [api, conversationId, keepCards]);

  const replaceMessage = useCallback((m: Message) => {
    setState((s) => ({ ...s, messages: merge(s.messages, [m]) }));
  }, []);

  const setReactions = useCallback((messageId: number, reactions: MessageReaction[]) => {
    setState((s) => ({ ...s, messages: s.messages.map((m) => (m.id === messageId ? { ...m, reactions } : m)) }));
  }, []);

  const send = useCallback(
    async (body: string, replyTo: Message | null, attach: { attachments: AttachmentInput[]; previews: Attachment[] } = { attachments: [], previews: [] }, retryOf?: string) => {
      const tempId = retryOf ?? `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
      const entry: PendingMessage = { tempId, body, replyTo, ...attach, createdAt: new Date().toISOString(), failed: false };
      setPending((p) => (retryOf ? p.map((x) => (x.tempId === retryOf ? entry : x)) : [...p, entry]));
      try {
        // The pending entry's id is the write's key: "prøv igen" reuses it, so a
        // send that landed but lost its answer is replayed, not sent twice.
        const res = await api.send(conversationId, body, replyTo?.id, attach.attachments, `send-${conversationId}-${tempId}`);
        replaceMessage(res.data);
        setPending((p) => p.filter((x) => x.tempId !== tempId));
      } catch {
        setPending((p) => p.map((x) => (x.tempId === tempId ? { ...x, failed: true } : x)));
      }
    },
    [api, conversationId, replaceMessage],
  );

  const retry = useCallback((p: PendingMessage) => send(p.body, p.replyTo, { attachments: p.attachments, previews: p.previews }, p.tempId), [send]);
  const discard = useCallback((tempId: string) => setPending((p) => p.filter((x) => x.tempId !== tempId)), []);

  // Per message, toggles reach the server one after another in tap order, so
  // the last answer is its final word — a pill's quick double tap and then
  // another is an add and then a remove, and must not overtake it. The
  // optimistic state stands until the last toggle has its answer; a failure
  // falls back to the newest answer the server gave, or to before the first tap.
  const chains = useRef(new Map<number, { tail: Promise<void>; n: number; known: MessageReaction[] }>());
  /** Toggle one emoji on a message, optimistically. */
  const toggleReaction = useCallback(
    (message: Message, emoji: string, url: string | null = null) => {
      const current = messagesRef.current.find((m) => m.id === message.id) ?? message;
      const existing = current.reactions.find((r) => r.emoji === emoji);
      const removing = !!existing?.mine;
      // Read-only until verified (OSO-1577): the sheet, and no optimistic emoji to take back. Taking your own off is allowed.
      if (gateBlocksAdding(!removing)) return Promise.resolve();
      const optimistic = removing
        ? current.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count - 1, mine: false } : r)).filter((r) => r.count > 0)
        : existing
          ? current.reactions.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, mine: true } : r))
          : [...current.reactions, { emoji, count: 1, mine: true, url }];
      setReactions(message.id, optimistic);
      const chain = chains.current.get(message.id) ?? { tail: Promise.resolve(), n: 0, known: current.reactions };
      chains.current.set(message.id, chain);
      const n = ++chain.n;
      chain.tail = chain.tail.then(async () => {
        try {
          chain.known = (removing ? await api.unreact(message.id, emoji) : await api.react(message.id, emoji)).data.reactions;
        } catch {
          // `known` stays the server's last word.
        }
        if (n === chain.n) {
          chains.current.delete(message.id);
          setReactions(message.id, chain.known);
        }
      });
      return chain.tail;
    },
    [api, setReactions],
  );

  const edit = useCallback(
    async (message: Message, body: string) => {
      // Both rendered forms go: the old ones hold the words being replaced.
      replaceMessage({ ...message, bodyMarkdown: body, bodyHtml: null, bodyBlocks: null, editedAt: new Date().toISOString() });
      try {
        replaceMessage((await api.edit(message.id, body)).data);
      } catch {
        replaceMessage(message);
      }
    },
    [api, replaceMessage],
  );

  const remove = useCallback(
    async (message: Message) => {
      setState((s) => ({ ...s, messages: s.messages.filter((m) => m.id !== message.id) }));
      try {
        await api.remove(message.id);
      } catch {
        replaceMessage(message);
      }
    },
    [api, replaceMessage],
  );

  return { ...state, messages, pending, loadOlder, send, retry, discard, toggleReaction, edit, remove, reload: load };
}
