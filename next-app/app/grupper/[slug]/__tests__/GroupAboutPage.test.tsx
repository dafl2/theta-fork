import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Suspense, type ReactNode } from "react";
import { ThetaError, type Group } from "@theta/api-client";
import GroupAboutPage from "../om/page";

/**
 * THE "OM" TAB (OSO-762) — the two things about it that can break silently.
 *
 *  1. `GET /groups/{ref}/members` is signed-in only, public group or not
 *     (OSO-695). The staff cards must be ABSENT for a reader with no session,
 *     not a sign-in prompt and not an empty card — the rest of the page is
 *     perfectly readable without them.
 *  2. The admin list and the moderator list are the same endpoint with a
 *     different `role`, and the user-visible fact is that they hold different
 *     people. (What pins that today is `membersKey` carrying every filter —
 *     `includeInherited` differs between these two as well, so `role`'s
 *     absence from the key would no longer show up here. The assertion is on
 *     the rendering, which is what a reader would notice.)
 *  3. `includeInherited` belongs on the ADMIN query and nowhere else: a
 *     sub-group's admins are often the parent's. The server does NOT refuse
 *     the flag beside `role=moderator` — it drops the virtual rows silently —
 *     so nothing but this assertion catches sending it unconditionally.
 *  4. The card renders FOUR facts and they must not collapse into one: rows in
 *     hand (kept even when a later fetch fails — react-query keeps `data`
 *     through an error), a list that is not this viewer's to see (absence), a
 *     failure (say so), and a request still in flight (a skeleton, so "nobody"
 *     and "not yet" do not look alike).
 */

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

// The description, the rules and the metadata are `GroupInfoSidebar`'s, tested
// where it lives; this file is about what the page adds around it.
vi.mock("@/components/GroupInfoSidebar", () => ({
  GroupInfoSidebar: () => <div data-testid="group-info" />,
}));

const signedIn = vi.hoisted(() => ({ current: undefined as boolean | undefined }));
vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => signedIn.current }));

const canRead = vi.hoisted(() => ({ current: true }));
vi.mock("@/lib/hooks/useGroupPage", () => ({
  useV1Group: () => ({
    data: {
      slug: "min-gruppe",
      name: "Min gruppe",
      parentGroup: null,
      can: { readContent: canRead.current },
    } as Group,
  }),
  invalidateGroupDocuments: vi.fn(),
}));

const GET = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { http: { GET: (...args: unknown[]) => GET(...args) } },
  dataOf: (r: { data: unknown }) => r.data,
  pageOf: (r: { rows: unknown[]; hasMore?: boolean }) => ({
    items: r.rows,
    hasMore: r.hasMore ?? false,
    nextCursor: r.hasMore ? "c2" : null,
    prevCursor: null,
  }),
}));

type Init = { params: { query?: { role?: string } } };

function member(id: number, name: string) {
  return { user: { id, name, avatar: { medium: null } } };
}

/** `role` and `includeInherited` as they went on the wire, per call. */
function queries() {
  return GET.mock.calls.map(
    (call) => (call[1] as { params: { query: Record<string, string> } }).params.query,
  );
}

async function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={queryClient}>
        {/* `use(params)` suspends on the first render, exactly as the router's
            own boundary catches in the app. */}
        <Suspense fallback={null}>
          <GroupAboutPage params={Promise.resolve({ slug: "min-gruppe" })} />
        </Suspense>
      </QueryClientProvider>,
    );
  });
}

beforeEach(() => {
  canRead.current = true;
  GET.mockReset();
  GET.mockImplementation((_path: string, init: Init) =>
    Promise.resolve({
      rows:
        init.params.query?.role === "admin"
          ? [member(1, "Ada")]
          : [member(2, "Bo")],
    }),
  );
});

describe("Om-fanen", () => {
  it("omits the staff entirely for a reader with no session", async () => {
    signedIn.current = false;
    await renderPage();

    expect(screen.getByTestId("group-info")).toBeTruthy();
    expect(screen.queryByText("Administratorer")).toBeNull();
    expect(screen.queryByText("Moderatorer")).toBeNull();
    expect(GET).not.toHaveBeenCalled();
  });

  /**
   * `GroupHeader` gives this tab to a non-member of a private group so they
   * can read what the group is before asking to join — and the members route
   * answers that reader 404. A refusal known before the request is a request
   * not to send: asking would also flash two skeleton cards that vanish when
   * the 404 lands.
   */
  it("omits the staff for a reader who may not see the content", async () => {
    signedIn.current = true;
    canRead.current = false;
    await renderPage();

    expect(screen.getByTestId("group-info")).toBeTruthy();
    expect(screen.queryByText("Administratorer")).toBeNull();
    expect(screen.queryByText("Moderatorer")).toBeNull();
    expect(GET).not.toHaveBeenCalled();
  });

  it("asks nothing, and waits, while the session is still unanswered", async () => {
    signedIn.current = undefined;
    await renderPage();

    expect(screen.queryByTestId("group-info")).toBeNull();
    expect(GET).not.toHaveBeenCalled();
  });

  it("keeps the two role lists apart", async () => {
    signedIn.current = true;
    await renderPage();

    expect(await screen.findByText("Ada")).toBeTruthy();
    expect(await screen.findByText("Bo")).toBeTruthy();

    expect(queries().map((q) => q.role)).toEqual(["admin", "moderator"]);
  });

  /**
   * A sub-group whose only administrators are the parent's would otherwise
   * show an empty card, while the Medlemmer tab beside it lists those people.
   * The moderator query must NOT carry the flag — the server drops it in
   * silence rather than refusing, so this assertion is the only thing that
   * would notice.
   */
  it("asks for inherited admins, and only on the admin query", async () => {
    signedIn.current = true;
    await renderPage();
    await screen.findByText("Ada");

    expect(queries()).toEqual([
      { role: "admin", includeInherited: "true" },
      { role: "moderator" },
    ]);
  });

  it("offers the rest of a long list rather than stopping silently", async () => {
    signedIn.current = true;
    // Distinct names per role: a query that matched a row in BOTH cards would
    // be a single-match `findBy` racing two commits, which is a flake, and it
    // would also stop proving the two cards hold different lists.
    GET.mockImplementation((_path: string, init: Init) =>
      Promise.resolve({
        rows: init.params.query?.role === "admin" ? [member(1, "Ada")] : [member(2, "Bo")],
        hasMore: true,
      }),
    );
    await renderPage();
    await screen.findByText("Ada");
    await screen.findByText("Bo");

    expect(screen.getAllByRole("button", { name: "Vis flere" })).toHaveLength(2);
  });

  it("says a failed list failed instead of looking empty", async () => {
    signedIn.current = true;
    GET.mockRejectedValue(
      new ThetaError({ code: "forbidden", message: "nej", status: 403 }),
    );
    await renderPage();

    await waitFor(() =>
      expect(screen.getAllByText("Listen kunne ikke indlæses.")).toHaveLength(2),
    );
  });

  /**
   * THE ONE THAT BIT #427 TOO. react-query keeps `data` when a LATER fetch
   * fails, so an arm that reads `error` before the rows replaces a list the
   * reader was already reading with a failure line — and removes the only
   * control that could retry it. `staleTime` is 60s and window-focus
   * refetching is on, so this needs no "Vis flere" click to happen.
   */
  it("keeps the rows it already has when a later fetch fails", async () => {
    signedIn.current = true;
    let calls = 0;
    GET.mockImplementation((_path: string, init: Init) => {
      calls += 1;
      if (calls > 2) {
        return Promise.reject(new ThetaError({ code: "forbidden", message: "nej", status: 403 }));
      }
      return Promise.resolve({
        rows: init.params.query?.role === "admin" ? [member(1, "Ada")] : [member(2, "Bo")],
        hasMore: true,
      });
    });
    await renderPage();
    await screen.findByText("Ada");

    fireEvent.click(screen.getAllByRole("button", { name: "Vis flere" })[0]!);
    await waitFor(() => expect(GET).toHaveBeenCalledTimes(3));

    expect(screen.getByText("Ada")).toBeTruthy();
    expect(screen.queryByText("Listen kunne ikke indlæses.")).toBeNull();
    // ...and the reader is told why the button did nothing.
    expect(screen.getByText("Resten af listen kunne ikke indlæses.")).toBeTruthy();
  });

  /**
   * `/me` is polled, so a session that lapses on the page leaves `signedIn`
   * true for up to one poll while the members route answers 401. That reader
   * is an anonymous reader, and an anonymous reader gets no section at all —
   * a prompt here would appear exactly where a cold anonymous load shows
   * nothing.
   */
  it("falls back to absence when the session lapses on the page", async () => {
    signedIn.current = true;
    GET.mockRejectedValue(
      new ThetaError({ code: "unauthenticated", message: "log ind", status: 401 }),
    );
    await renderPage();
    expect(await screen.findByTestId("group-info")).toBeTruthy();
    expect(screen.queryByText("Administratorer")).toBeNull();
    expect(screen.queryByText("Listen kunne ikke indlæses.")).toBeNull();
  });

  /** The page comes whole: nothing of it while the list is still in flight. */
  it("waits for the list before it shows", async () => {
    signedIn.current = true;
    GET.mockImplementation(() => new Promise(() => {}));
    await renderPage();

    expect(screen.queryByTestId("group-info")).toBeNull();
    expect(screen.queryByText("Administratorer")).toBeNull();
  });

  /** A 404 is the members route saying "not yours to see" (D7), which is an
   *  answer — absence is the honest render, not an error. */
  it("renders nothing at all when the list is not the viewer's to see", async () => {
    signedIn.current = true;
    GET.mockRejectedValue(
      new ThetaError({ code: "notFound", message: "findes ikke", status: 404 }),
    );
    await renderPage();
    expect(await screen.findByTestId("group-info")).toBeTruthy();
    expect(screen.queryByText("Administratorer")).toBeNull();
    expect(screen.queryByText("Listen kunne ikke indlæses.")).toBeNull();
  });
});
