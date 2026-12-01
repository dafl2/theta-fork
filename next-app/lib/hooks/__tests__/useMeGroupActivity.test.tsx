import { it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { meKey, useMe } from "../useConversations";
import { useMyGroups } from "../useMyGroups";
import { useFollowedGroups } from "../useFollowGroup";

/**
 * The side menu's unread counts follow `/me`'s poll: when `groupActivity`
 * moves, the groups list is read again — and only then.
 */

const server = setupServer();
const meta = { requestId: "req_test" };
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const me = (groupActivity: string | null) => ({
  id: 7,
  name: "Thea",
  firstName: "Thea",
  lastName: null,
  email: "t@example.dk",
  avatar: null,
  badges: { unreadNotificationCount: 0, unreadConversationCount: 0, unreadMessageCount: 0, hasUnseenDmActivity: false },
  can: { createGroup: true, administerSite: false, invite: true },
  locale: null,
  theme: null,
  textSize: null,
  boldText: null,
  highContrast: null,
  experiments: [],
  welcome: false,
  groupActivity,
});

it("reads the groups again when /me's groupActivity moves, not on every poll", async () => {
  let marker: string | null = "aaaa";
  let meReads = 0;
  let groupReads = 0;
  server.use(
    http.get("*/api/v1/me", () => {
      meReads += 1;
      return HttpResponse.json({ data: me(marker), meta: { ...meta, state: `st_${meReads}`, pollAfterMs: 60_000 } });
    }),
    http.get("*/api/v1/groups", () => {
      groupReads += 1;
      return HttpResponse.json({ data: [], meta, page: { hasMore: false, nextCursor: null } });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  renderHook(() => [useMe(), useMyGroups()], { wrapper });

  await waitFor(() => expect(meReads).toBe(1));
  await waitFor(() => expect(groupReads).toBe(1));

  // A poll with the same marker: the list stays as it is.
  await act(() => queryClient.refetchQueries({ queryKey: meKey }));
  expect(meReads).toBe(2);
  expect(groupReads).toBe(1);

  // Somebody posted: the list is read again.
  marker = "bbbb";
  await act(() => queryClient.refetchQueries({ queryKey: meKey }));
  await waitFor(() => expect(groupReads).toBe(2));
});

// OSO-1524, review round 1: the marker moves for followed groups too, and Følger's counts follow it.
it("reads the followed groups again when the marker moves", async () => {
  let marker: string | null = "aaaa";
  let meReads = 0;
  let followedReads = 0;
  server.use(
    http.get("*/api/v1/me", () => {
      meReads += 1;
      return HttpResponse.json({ data: me(marker), meta: { ...meta, state: `st_${meReads}`, pollAfterMs: 60_000 } });
    }),
    http.get("*/api/v1/groups", ({ request }) => {
      if (new URL(request.url).searchParams.get("member") === "following") followedReads += 1;
      return HttpResponse.json({ data: [], meta, page: { hasMore: false, nextCursor: null } });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  renderHook(() => [useMe(), useFollowedGroups()], { wrapper });
  await waitFor(() => expect(followedReads).toBe(1));
  marker = "bbbb";
  await act(() => queryClient.refetchQueries({ queryKey: meKey }));
  await waitFor(() => expect(followedReads).toBe(2));
});

/** Drafts follow whose they are (OSO-1216): `theta:draft-owner` holds a user id. */
async function readMe(data: ReturnType<typeof me> | null) {
  server.use(
    http.get("*/api/v1/me", () => HttpResponse.json({ data, meta: { ...meta, state: "st", pollAfterMs: 60_000 } })),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useMe(), { wrapper });
  await waitFor(() => expect(result.current.isPending).toBe(false));
}

it("keeps the drafts when /me says nobody is signed in (an expired session is not someone else, OSO-1216)", async () => {
  localStorage.setItem("theta:draft-owner", "7");
  localStorage.setItem("theta:draft:post:haven", "halvfærdigt opslag");
  await readMe(null);
  expect(localStorage.getItem("theta:draft:post:haven")).toBe("halvfærdigt opslag");
  expect(localStorage.getItem("theta:draft-owner")).toBe("7");
  localStorage.clear();
});

it("drops the drafts when another user signs in, and marks them the new reader's", async () => {
  localStorage.setItem("theta:draft-owner", "3");
  localStorage.setItem("theta:draft:post:haven", "halvfærdigt opslag");
  localStorage.setItem("theta:menu-folds", "keep");
  await readMe(me(null));
  expect(localStorage.getItem("theta:draft:post:haven")).toBeNull();
  expect(localStorage.getItem("theta:menu-folds")).toBe("keep");
  expect(localStorage.getItem("theta:draft-owner")).toBe("7");
  localStorage.clear();
});

it("keeps the drafts of the reader who is signed in", async () => {
  localStorage.setItem("theta:draft-owner", "7");
  localStorage.setItem("theta:draft:post:haven", "halvfærdigt opslag");
  await readMe(me(null));
  expect(localStorage.getItem("theta:draft:post:haven")).toBe("halvfærdigt opslag");
  localStorage.clear();
});

it("claims drafts nobody has claimed yet (written before the marker existed)", async () => {
  localStorage.setItem("theta:draft:post:haven", "halvfærdigt opslag");
  await readMe(me(null));
  expect(localStorage.getItem("theta:draft:post:haven")).toBe("halvfærdigt opslag");
  expect(localStorage.getItem("theta:draft-owner")).toBe("7");
  localStorage.clear();
});
