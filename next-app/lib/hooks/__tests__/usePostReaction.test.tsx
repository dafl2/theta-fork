import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { ReactionSummary } from "@theta/api-client";
import { usePostReaction } from "../usePostReaction";
import type { ReactNode } from "react";

/**
 * WHAT THESE TESTS ARE NO LONGER ALLOWED TO ASSERT
 *
 * Four of the old cases checked ARITHMETIC — "decrements the old emoji",
 * "counts never go below zero, and a zero-count entry drops out", "adds a new
 * entry with count 1", "records the custom emoji's URL in the optimistic
 * entry". Every one of them was testing `applyOptimisticSwap`, twenty-two
 * lines whose whole job was to guess what `counts_for_post` would have
 * returned, because the old response did not say.
 *
 * `PUT /posts/{id}/reaction` returns the complete `ReactionSummary`. So the
 * behaviour those cases protected — the pill reacts instantly, the counts end
 * up right, and a 1 Hz poll landing mid-click does not flicker the state back
 * — is asserted here against the new path: a click moves its own pill by one
 * (OSO-1242), the server's summary replaces it, and the response is spliced
 * into the cache so the next poll already agrees.
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let queryClient: QueryClient;

function createWrapper() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

/** `{ like: 3, love: 1 }`-style shorthand for a summary fixture. */
function summary(record: Record<string, number>, mine: string | null = null): ReactionSummary {
  return {
    counts: Object.entries(record).map(([emoji, count]) => ({
      emoji,
      count,
      mine: emoji === mine,
      url: null,
    })),
    mine,
  };
}

function countOf(list: ReactionSummary["counts"], emoji: string): number {
  return list.find((c) => c.emoji === emoji)?.count ?? 0;
}

function respondWith(result: ReactionSummary, postId = 1) {
  server.use(
    http.put("/api/v1/posts/:id/reaction", () =>
      HttpResponse.json({ data: { postId, reactions: result }, meta })
    ),
    http.delete("/api/v1/posts/:id/reaction", () =>
      HttpResponse.json({ data: { postId, reactions: result }, meta })
    )
  );
}

describe("usePostReaction", () => {
  it("renders the document's counts and every emoji that is mine (OSO-1242)", () => {
    const doc: ReactionSummary = {
      counts: [
        { emoji: "like", count: 3, mine: true, url: null },
        { emoji: "love", count: 1, mine: false, url: null },
        { emoji: "wow", count: 2, mine: true, url: null },
      ],
      mine: "wow",
    };
    const { result } = renderHook(() => usePostReaction(1, doc), { wrapper: createWrapper() });

    expect(result.current.counts).toEqual(doc.counts);
    expect(result.current.mine.map((r) => r.emoji)).toEqual(["like", "wow"]);
  });

  it("takes MY pill back at once, by name, and leaves my other emojis alone", async () => {
    let asked: string | null = null;
    server.use(
      http.delete("/api/v1/posts/:id/reaction", ({ request }) => {
        asked = new URL(request.url).searchParams.get("emoji");
        return HttpResponse.json({ data: { postId: 1, reactions: summary({ love: 1 }, "love") }, meta });
      }),
    );
    const doc: ReactionSummary = {
      counts: [
        { emoji: "like", count: 1, mine: true, url: null },
        { emoji: "love", count: 1, mine: true, url: null },
      ],
      mine: "love",
    };
    const { result } = renderHook(() => usePostReaction(1, doc), { wrapper: createWrapper() });

    act(() => {
      result.current.handleReact("like");
    });

    // Same commit as the click: the pill nobody holds any more is gone.
    expect(result.current.counts.map((c) => c.emoji)).toEqual(["love"]);
    expect(result.current.mine.map((r) => r.emoji)).toEqual(["love"]);
    await waitFor(() => expect(asked).toBe("like"));
  });

  it("adds a second emoji beside the first: the pill moves by one at once", () => {
    respondWith(summary({ like: 4, love: 1 }, "like"));
    const doc: ReactionSummary = {
      counts: [
        { emoji: "love", count: 1, mine: true, url: null },
        { emoji: "like", count: 3, mine: false, url: null },
      ],
      mine: "love",
    };
    const { result } = renderHook(() => usePostReaction(1, doc), { wrapper: createWrapper() });

    act(() => {
      result.current.handleReact("like");
    });

    expect(countOf(result.current.counts, "like")).toBe(4);
    expect(result.current.mine.map((r) => r.emoji)).toEqual(["love", "like"]);
  });

  /**
   * OSO-431 — a custom emoji's picture, before the server has answered. The
   * pill a click adds is drawn from the url the picker handed over; without it
   * a bare shortcode went to Twemoji and drew a broken image.
   */
  it("draws a NEW custom emoji's pill on the end, with the clicked image", async () => {
    const answered: ReactionSummary = {
      counts: [
        { emoji: "like", count: 1, mine: false, url: null },
        { emoji: "brosten", count: 1, mine: true, url: "/api/v1/media/9/full" },
      ],
      mine: "brosten",
    };
    respondWith(answered);
    const { result, rerender } = renderHook(
      ({ reactions }: { reactions: ReactionSummary }) => usePostReaction(1, reactions),
      { wrapper: createWrapper(), initialProps: { reactions: summary({ like: 1 }) } }
    );

    act(() => {
      result.current.handleReact("brosten", "/api/v1/media/9/full");
    });
    expect(result.current.counts).toEqual(answered.counts);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    act(() => {
      rerender({ reactions: answered });
    });
    // The override lifts and the authoritative summary answers instead.
    expect(result.current.counts).toEqual(answered.counts);
  });

  // OSO-340: a poll refetch hands the hook fresh props, and a reaction from
  // somebody else must appear without a hard refresh.
  it("follows the document when a poll delivers new state", () => {
    const { result, rerender } = renderHook(
      ({ reactions }: { reactions: ReactionSummary }) => usePostReaction(1, reactions),
      { wrapper: createWrapper(), initialProps: { reactions: summary({}) } }
    );

    expect(result.current.mine).toEqual([]);
    expect(result.current.counts).toEqual([]);

    act(() => {
      rerender({ reactions: summary({ love: 1 }) });
    });

    expect(result.current.mine).toEqual([]);
    expect(countOf(result.current.counts, "love")).toBe(1);
  });

  /**
   * OSO-340. A poll tick that lands mid-click carries the PRE-click document,
   * and the pill must not flicker back until the server has answered.
   */
  it("keeps the optimistic pill while a toggle is in flight", async () => {
    let resolveRequest: (() => void) | null = null;
    server.use(
      http.put(
        "/api/v1/posts/:id/reaction",
        () =>
          new Promise((resolve) => {
            resolveRequest = () =>
              resolve(
                HttpResponse.json({
                  data: { postId: 1, reactions: summary({ like: 1 }, "like") },
                  meta,
                })
              );
          })
      )
    );

    const { result, rerender } = renderHook(
      ({ reactions }: { reactions: ReactionSummary }) => usePostReaction(1, reactions),
      { wrapper: createWrapper(), initialProps: { reactions: summary({}) } }
    );

    act(() => {
      result.current.handleReact("like");
    });
    expect(result.current.mine.map((r) => r.emoji)).toEqual(["like"]);

    // The stale document lands mid-mutation.
    act(() => {
      rerender({ reactions: summary({}) });
    });
    expect(countOf(result.current.counts, "like")).toBe(1);

    await act(async () => {
      resolveRequest?.();
      await new Promise((r) => setTimeout(r, 0));
    });

    // Settled: the document is authoritative again.
    act(() => {
      rerender({ reactions: summary({ like: 1 }, "like") });
    });
    expect(result.current.mine.map((r) => r.emoji)).toEqual(["like"]);
    expect(countOf(result.current.counts, "like")).toBe(1);
  });

  // OSO-340/341: on, then off again before the first request settles, must
  // leave it OFF — a poll tick in between must not bring it back.
  it("shows the last of two quick clicks on one pill", async () => {
    const resolvers: (() => void)[] = [];
    const answer = (reactions: ReactionSummary) => () =>
      new Promise<Response>((resolve) => {
        resolvers.push(() => resolve(HttpResponse.json({ data: { postId: 1, reactions }, meta })));
      });
    server.use(
      http.put("/api/v1/posts/:id/reaction", answer(summary({ wow: 1 }, "wow"))),
      http.delete("/api/v1/posts/:id/reaction", answer(summary({})))
    );

    const { result, rerender } = renderHook(
      ({ reactions }: { reactions: ReactionSummary }) => usePostReaction(1, reactions),
      { wrapper: createWrapper(), initialProps: { reactions: summary({}) } }
    );

    act(() => {
      result.current.handleReact("wow");
    });
    act(() => {
      result.current.handleReact("wow");
    });
    expect(result.current.counts).toEqual([]);

    // One post's writes go one at a time (the mutation scope).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(resolvers.length).toBe(1);

    // The first (stale) request settles and its answer is what the cache holds.
    await act(async () => {
      resolvers[0]();
      await new Promise((r) => setTimeout(r, 0));
    });
    act(() => {
      rerender({ reactions: summary({ wow: 1 }, "wow") });
    });
    expect(result.current.counts).toEqual([]);

    await waitFor(() => expect(resolvers.length).toBe(2));
    await act(async () => {
      resolvers[1]();
      await new Promise((r) => setTimeout(r, 0));
    });
    act(() => {
      rerender({ reactions: summary({}) });
    });
    expect(result.current.counts).toEqual([]);
  });

  /**
   * Two DIFFERENT emojis in quick succession: each answer is a whole summary,
   * so if the ❤️ answer were spliced after the 👍 one, 👍 would vanish until
   * the next read. The writes are sent in order and the server serialises them
   * (`lockPostReactions`), so the later answer carries both.
   */
  it("keeps both pills when two different emojis are tapped quickly", async () => {
    const answers: Record<string, ReactionSummary> = {
      "❤️": { counts: [{ emoji: "❤️", count: 1, mine: true, url: null }], mine: "❤️" },
      "👍": {
        counts: [
          { emoji: "❤️", count: 1, mine: true, url: null },
          { emoji: "👍", count: 1, mine: true, url: null },
        ],
        mine: "👍",
      },
    };
    const sent: string[] = [];
    server.use(
      http.put("/api/v1/posts/:id/reaction", async ({ request }) => {
        const { emoji } = (await request.json()) as { emoji: string };
        sent.push(emoji);
        return HttpResponse.json({ data: { postId: 1, reactions: answers[emoji] }, meta });
      })
    );
    const wrapper = createWrapper();
    queryClient.setQueryData(["v1", "post", 1], { id: 1, reactions: summary({}) });
    const { result } = renderHook(
      () => {
        const doc = useQuery<{ reactions: ReactionSummary }>({ queryKey: ["v1", "post", 1], queryFn: () => new Promise(() => {}), enabled: false }).data!;
        return usePostReaction(1, doc.reactions);
      },
      { wrapper }
    );

    act(() => {
      result.current.handleReact("❤️");
    });
    act(() => {
      result.current.handleReact("👍");
    });

    await waitFor(() => expect(sent).toEqual(["❤️", "👍"]));
    await waitFor(() => expect(result.current.counts.map((c) => c.emoji)).toEqual(["❤️", "👍"]));
    expect(result.current.mine.map((r) => r.emoji)).toEqual(["❤️", "👍"]);
  });

  it("undoes the pill and says why when the server refuses it", async () => {
    const message = "Reaktionen kunne ikke gemmes.";
    server.use(
      http.put("/api/v1/posts/:id/reaction", () =>
        HttpResponse.json({ error: { code: "conflict", message }, meta }, { status: 409 })
      )
    );
    const { result } = renderHook(() => usePostReaction(1, summary({ like: 1 })), {
      wrapper: createWrapper(),
    });

    act(() => {
      result.current.handleReact("wow");
    });
    expect(countOf(result.current.counts, "wow")).toBe(1);

    await waitFor(() => expect(result.current.notice).toBe(message));
    expect(result.current.counts.map((c) => c.emoji)).toEqual(["like"]);
  });

  /**
   * THE REASON THE PENDING GUARD COULD GO. The response is spliced into every
   * cached document that carries this post, so the next poll tick already has
   * the new summary — instead of four `invalidateQueries` calls refetching the
   * home feed, the group feed, the thread and the post on every single click.
   */
  /**
   * A READ THAT LEFT BEFORE THE WRITE MUST NOT LAND AFTER IT (Thea, 2026-11-24:
   * "when removing my reaction it sometimes is added automatically again").
   * A feed refetch already on its way when the reader takes a reaction back
   * carries the old summary — the reaction still theirs. It used to arrive after
   * the answer had been spliced in, overwrite it, and the pill came back.
   */
  it("does not let a refetch that started before the click bring a taken-back reaction back", async () => {
    respondWith(summary({}), 5);
    const key = ["v1", "feed-race"];
    let served = 0;
    let releaseStale!: () => void;
    const wrapper = createWrapper();
    const { result } = renderHook(
      () => {
        const feed = useQuery({
          queryKey: key,
          queryFn: async () => {
            served += 1;
            // The first refetch is slow, and read the reaction as still mine.
            if (served === 2) await new Promise<void>((r) => (releaseStale = r));
            return { post: { id: 5, reactions: served <= 2 ? summary({ like: 1 }, "like") : summary({}) } };
          },
          staleTime: Infinity,
        });
        const reactions = feed.data?.post.reactions ?? summary({ like: 1 }, "like");
        return { feed, ...usePostReaction(5, reactions) };
      },
      { wrapper },
    );
    await waitFor(() => expect(result.current.feed.data).toBeDefined());

    // A refetch sets off (a poll, a focus), and before it is back the reader takes the like back.
    act(() => {
      void queryClient.refetchQueries({ queryKey: key });
    });
    await waitFor(() => expect(served).toBe(2));
    act(() => result.current.handleReact("like"));
    await waitFor(() => expect(countOf(result.current.counts, "like")).toBe(0));
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));

    // The old read comes back now.
    await act(async () => releaseStale());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(countOf(result.current.counts, "like")).toBe(0);
    expect(result.current.mine).toEqual([]);
  });

  it("splices the response into the cached feed rather than invalidating it", async () => {
    respondWith(summary({ like: 1 }, "like"), 77);

    const { result } = renderHook(() => usePostReaction(77, summary({})), {
      wrapper: createWrapper(),
    });

    queryClient.setQueryData(["v1", "home-feed", "newest"], {
      pageParams: [null],
      pages: [
        {
          items: [{ post: { id: 77, reactions: summary({}) } }],
          nextCursor: null,
          prevCursor: null,
          hasMore: false,
        },
      ],
    });

    act(() => {
      result.current.handleReact("like");
    });

    await waitFor(() => {
      const cached = queryClient.getQueryData(["v1", "home-feed", "newest"]) as {
        pages: { items: { post: { reactions: ReactionSummary } }[] }[];
      };
      expect(cached.pages[0].items[0].post.reactions.mine).toBe("like");
      expect(cached.pages[0].items[0].post.reactions.counts[0].count).toBe(1);
    });
  });

  /**
   * THE SPLICE IS STRUCTURAL, SO ITS PREDICATE HAS TO BE ABOUT SHAPE.
   *
   * `record.id === postId && "reactions" in record` matches a cached DM
   * MESSAGE too: a message has an `id` — in a different id space, so a
   * collision is ordinary, not exotic — and a `reactions` field that is a
   * `MessageReaction[]`, not a `ReactionSummary`. Replacing that array with
   * `{counts, mine}` makes `MessageBubble` read `message.reactions.length` as
   * `undefined > 0` (the pills silently vanish) and `message.reactions.some(…)`
   * throw `TypeError: … .some is not a function` the moment the reader clicks
   * that message's react button.
   */
  it("does not overwrite a DM message that happens to share the post's id", async () => {
    respondWith(summary({ like: 1 }, "like"), 4711);

    const { result } = renderHook(() => usePostReaction(4711, summary({})), {
      wrapper: createWrapper(),
    });

    const messageReactions = [{ emoji: "👍", url: null, users: [{ id: 3, name: "Bo" }] }];
    queryClient.setQueryData(["v1", "conversation-messages", 9], {
      pageParams: [null],
      pages: [
        {
          items: [{ id: 4711, body: "hej", reactions: messageReactions }],
          nextCursor: null,
          prevCursor: null,
          hasMore: false,
        },
      ],
    });
    // The post whose id collides really is updated, so this is not a test that
    // the splice stopped working.
    queryClient.setQueryData(["v1", "post", 4711], { id: 4711, reactions: summary({}) });

    act(() => {
      result.current.handleReact("like");
    });

    await waitFor(() => {
      const post = queryClient.getQueryData(["v1", "post", 4711]) as {
        reactions: ReactionSummary;
      };
      expect(post.reactions.mine).toBe("like");
    });

    const dm = queryClient.getQueryData(["v1", "conversation-messages", 9]) as {
      pages: { items: { reactions: unknown }[] }[];
    };
    const cachedMessage = dm.pages[0].items[0].reactions;
    expect(Array.isArray(cachedMessage)).toBe(true);
    expect(cachedMessage).toEqual(messageReactions);
  });

  /**
   * THE SPLICE MUST NOT TOUCH A QUERY IT CHANGED NOTHING IN
   *
   * `setQueriesData` visits EVERY cached `["v1", …]` query, and react-query
   * dispatches a `success` on each one it is handed a value for — even one
   * identical to what was there. That restarted every staleTime clock in the
   * cache on every click.
   *
   * Asserted on `dataUpdatedAt`, because that is the observable the dispatch
   * moves and the reason the flag was being cleared.
   */
  it("does not write to cached queries the reacted post is not in", async () => {
    respondWith(summary({ like: 1 }, "like"));

    const { result } = renderHook(() => usePostReaction(1, summary({})), {
      wrapper: createWrapper(),
    });

    // A document with nothing to do with post 1: another post's card, and
    // post 1's own, which the write does change.
    queryClient.setQueryData(["v1", "post", 99], { id: 99, reactions: summary({}) });
    queryClient.setQueryData(["v1", "post", 1], { id: 1, reactions: summary({}) });
    const before = queryClient.getQueryState(["v1", "post", 99])?.dataUpdatedAt;
    // The clock has 1ms resolution, so give the write a tick to land later.
    await new Promise((r) => setTimeout(r, 2));

    act(() => {
      result.current.handleReact("like");
    });
    await waitFor(() => {
      const post = queryClient.getQueryData(["v1", "post", 1]) as { reactions: ReactionSummary };
      expect(post.reactions.mine).toBe("like");
    });

    expect(queryClient.getQueryState(["v1", "post", 99])?.dataUpdatedAt).toBe(before);
  });
});
