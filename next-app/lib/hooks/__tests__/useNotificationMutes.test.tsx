import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  draftOf,
  muteOptionsKey,
  muteOptionsPatch,
  useSetPostMuted,
  useUpdateNotificationMuteOptions,
  type NotificationMuteOptions,
} from "../useNotificationMutes";

const meta = { requestId: "req_test" };

function options(over: Partial<NotificationMuteOptions> = {}): NotificationMuteOptions {
  return {
    category: { key: "reactions", push: true, inApp: true, email: false },
    post: { id: 42, excerpt: "Fællesspisning", muted: false },
    event: null,
    group: { id: 7, name: "Naboerne", muted: true },
    ...over,
  } as NotificationMuteOptions;
}

describe("muteOptionsPatch: only what changed", () => {
  it("sends nothing when nothing was touched", () => {
    const o = options();
    expect(muteOptionsPatch(o, draftOf(o))).toBeNull();
  });

  it("reads the ticks off the current state: a channel that is off is ticked", () => {
    expect(draftOf(options())).toEqual({ push: false, inApp: false, email: true, post: false, event: false, group: true });
  });

  it("ticking the whole type turns off only the channels still on", () => {
    const o = options();
    expect(muteOptionsPatch(o, { ...draftOf(o), push: true, inApp: true, email: true })).toEqual({
      category: { push: false, inApp: false },
    });
  });

  it("unticking what was ticked turns it back on", () => {
    const o = options();
    expect(muteOptionsPatch(o, { ...draftOf(o), email: false, group: false })).toEqual({
      category: { email: true },
      group: false,
    });
  });

  it("mutes the post and leaves the rest unnamed", () => {
    const o = options();
    expect(muteOptionsPatch(o, { ...draftOf(o), post: true })).toEqual({ post: true });
  });

  it("never names what was not offered: no in-app for messages, no event when there is none", () => {
    const o = options({ category: { key: "messages", push: true, inApp: null, email: true }, event: null });
    expect(muteOptionsPatch(o, { ...draftOf(o), inApp: true, event: true, push: true })).toEqual({
      category: { push: false },
    });
  });
});

let patched: unknown[] = [];
let posts: string[] = [];
const server = setupServer(
  http.patch("/api/v1/notifications/:id/mute-options", async ({ request }) => {
    patched.push(await request.json());
    return HttpResponse.json({ data: options({ post: { id: 42 as never, excerpt: "Fællesspisning", muted: true } }), meta });
  }),
  http.put("/api/v1/posts/:id/mute", ({ params }) => {
    posts.push(`PUT ${params.id}`);
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete("/api/v1/posts/:id/mute", ({ params }) => {
    posts.push(`DELETE ${params.id}`);
    return new HttpResponse(null, { status: 204 });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  patched = [];
  posts = [];
});
afterAll(() => server.close());

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}

describe("useUpdateNotificationMuteOptions", () => {
  it("PATCHes the change, keeps the answer, and re-reads where the post is drawn, not the settings", async () => {
    const { qc, wrapper } = setup();
    for (const key of [["v1", "post", 42], ["v1", "home-feed"], ["v1", "notification-preferences"]]) {
      qc.setQueryData(key, {});
    }
    const { result } = renderHook(() => useUpdateNotificationMuteOptions(5), { wrapper });

    await act(() => result.current.mutateAsync({ post: true }));

    expect(patched).toEqual([{ post: true }]);
    expect(qc.getQueryData<NotificationMuteOptions>(muteOptionsKey(5))?.post?.muted).toBe(true);
    expect(qc.getQueryState(["v1", "post", 42])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["v1", "home-feed"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["v1", "notification-preferences"])?.isInvalidated).toBe(false);
  });

  it("re-reads the settings document after a type or group change", async () => {
    const { qc, wrapper } = setup();
    qc.setQueryData(["v1", "notification-preferences"], {});
    const { result } = renderHook(() => useUpdateNotificationMuteOptions(5), { wrapper });

    await act(() => result.current.mutateAsync({ group: false }));

    expect(qc.getQueryState(["v1", "notification-preferences"])?.isInvalidated).toBe(true);
  });
});

describe("useSetPostMuted", () => {
  it("PUTs to mute and DELETEs to unmute, then re-reads the post", async () => {
    const { qc, wrapper } = setup();
    const keys = [["v1", "post", 42], ["v1", "home-feed"], ["v1", "group-posts", "naboerne"], ["v1", "event-posts", 3, "post", 42]];
    for (const key of keys) qc.setQueryData(key, {});
    const { result } = renderHook(() => useSetPostMuted(42), { wrapper });

    await act(() => result.current.mutateAsync(true));
    await act(() => result.current.mutateAsync(false));

    expect(posts).toEqual(["PUT 42", "DELETE 42"]);
    // Every place the post's ⋮ is drawn, an event's discussion included.
    for (const key of keys) expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("writes the answer into every cached copy, which a feed's ifChanged re-read would not", async () => {
    const { qc, wrapper } = setup();
    const card = { id: 42, can: { pin: false }, notificationsMuted: false };
    qc.setQueryData(["v1", "home-feed"], { pages: [{ items: [{ kind: "post", post: card }] }] });
    qc.setQueryData(["v1", "post", 42], card);
    const { result } = renderHook(() => useSetPostMuted(42), { wrapper });

    await act(() => result.current.mutateAsync(true));

    const feed = qc.getQueryData<{ pages: { items: { post: typeof card }[] }[] }>(["v1", "home-feed"]);
    expect(feed?.pages[0].items[0].post.notificationsMuted).toBe(true);
    expect(qc.getQueryData<typeof card>(["v1", "post", 42])?.notificationsMuted).toBe(true);
  });
});
