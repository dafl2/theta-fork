import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { delay, http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { Suspense, type Ref } from "react";
import MembersPage from "../medlemmer/page";

/**
 * PENDING REQUESTS ON THE MEDLEMMER TAB (OSO-1252). An admin missed two
 * requests in a few days because they only waited under Admin →
 * Medlemsanmodninger. Who sees them here is `pendingCounts`, the server's
 * answer; the rows are the admin queue's, without its Udeluk.
 */

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/grupper/alfa/medlemmer",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
// The member list is `MemberGrid`'s, tested where it lives. Its search field
// is where focus goes once the last request is answered.
vi.mock("@/components/MemberGrid", () => ({
  MemberGrid: ({ searchRef }: { searchRef?: Ref<HTMLInputElement> }) => (
    <div data-testid="member-grid">
      <input ref={searchRef} aria-label="Søg efter medlemmer" />
    </div>
  ),
}));

const meta = { requestId: "req_test" };

const fresh = () => ({
  moderator: true,
  requests: [] as number[],
  answered: [] as number[],
  queueReads: 0,
  /** The status a failing approve answers with: 500, or 409 when somebody else got there first. */
  failApprove: 0,
  /** Holds the queue's answer back, for what the page draws before it. */
  queueDelay: 0,
  /** Holds an approve back, for the row while it is in flight. */
  approveDelay: 0,
});

/**
 * A NEW OBJECT PER TEST, NOT A RESET ONE (OSO-1496). "Locks the whole row"
 * ends with its approve still held back; it lands some 300ms later, in
 * whichever test is running then. Into a shared object it answered that
 * test's Person 7, and "moves focus up" lost its row on a slow CI runner.
 * A handler keeps the object it started with, so a late one writes into its
 * own test's, which nobody reads any more.
 */
let state = fresh();

const waiting = () => state.requests.filter((id) => !state.answered.includes(id));

function group() {
  return {
    id: 1,
    slug: "alfa",
    name: "Alfa",
    memberCount: 3,
    parentGroup: null,
    ancestors: [],
    depth: 1,
    audience: null,
    viewerMembership: { status: "active", role: state.moderator ? "admin" : "member" },
    can: { readContent: true, moderate: state.moderator, administer: state.moderator },
    // Null for a viewer who may not work the queues, as the server sends it.
    pendingCounts: state.moderator ? { requests: waiting().length, flags: 0, spamReports: 0 } : null,
  };
}

function request(id: number) {
  return {
    user: { id, name: `Person ${id}`, avatar: { small: null, medium: null, large: null } },
    status: "pending",
    role: "member",
    createdAt: "2024-01-01T00:00:00.000Z",
    applicationAnswers: null,
    can: { approve: true, reject: true, ban: true },
  };
}

const server = setupServer(
  http.get("*/api/v1/groups/alfa", () => HttpResponse.json({ data: group(), meta })),
  http.get("*/api/v1/groups/alfa/members", async ({ request: req }) => {
    if (new URL(req.url).searchParams.get("status") === "pending") state.queueReads++;
    if (state.queueDelay) await delay(state.queueDelay);
    return HttpResponse.json({
      data: waiting().map(request),
      page: { nextCursor: null, prevCursor: null, hasMore: false },
      meta,
    });
  }),
  http.post("*/api/v1/groups/alfa/members/:userId/approve", async ({ params }) => {
    const mine = state;
    if (mine.approveDelay) await delay(mine.approveDelay);
    if (mine.failApprove) {
      return HttpResponse.json({ error: { code: "conflict", message: "boom" }, meta }, { status: mine.failApprove });
    }
    mine.answered.push(Number(params.userId));
    return HttpResponse.json({ data: { ...request(Number(params.userId)), status: "active" }, meta });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());
afterEach(() => server.resetHandlers());
beforeEach(() => {
  state = fresh();
});

async function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={null}>
          <MembersPage params={Promise.resolve({ slug: "alfa" })} />
        </Suspense>
      </QueryClientProvider>,
    );
  });
  await screen.findByTestId("member-grid");
}

const heading = (count: number) => screen.findByRole("heading", { name: `Anmodninger om medlemskab (${count})` });
const section = async (count: number) => (await heading(count)).closest("section")!;

describe("pending requests on the Medlemmer tab", () => {
  it("shows a moderator the requests, each button naming the person, and no Udeluk", async () => {
    state.requests = [7, 8];
    await renderPage();

    const box = await section(2);
    await within(box).findByText("Person 7");
    expect(within(box).getByRole("button", { name: "Godkend Person 7" })).toBeTruthy();
    expect(within(box).getByRole("button", { name: "Afvis Person 8" })).toBeTruthy();
    // Udeluk is permanent and stays on the admin page.
    expect(within(box).queryByRole("button", { name: /Udeluk/ })).toBeNull();
    // Two fit; nothing to send anyone on to.
    expect(within(box).queryByRole("link", { name: "Se alle anmodninger" })).toBeNull();
  });

  it("shows the first three and links to the admin page for the rest", async () => {
    state.requests = [1, 2, 3, 4, 5];
    await renderPage();

    const box = await section(5);
    await waitFor(() => expect(within(box).getAllByRole("button", { name: /^Godkend/ })).toHaveLength(3));
    expect(within(box).queryByText("Person 4")).toBeNull();
    expect(within(box).getByRole("link", { name: "Se alle anmodninger" }).getAttribute("href")).toBe(
      "/grupper/alfa/admin/anmodninger",
    );
  });

  it("draws the heading at once, so the members below do not jump when the rows come", async () => {
    state.requests = [7, 8];
    state.queueDelay = 300;
    await renderPage();

    await heading(2);
    expect(screen.queryByText("Person 7")).toBeNull();
    await screen.findByText("Person 7");
  });

  it("says who was approved and moves focus to the next request", async () => {
    state.requests = [7, 8];
    await renderPage();

    const approve = await screen.findByRole("button", { name: "Godkend Person 7" });
    approve.focus();
    fireEvent.click(approve);

    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Person 7 er godkendt"));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Godkend Person 8" })));
  });

  it("goes away once the last request is approved, and focus goes to the member search", async () => {
    state.requests = [7];
    await renderPage();

    const approve = await screen.findByRole("button", { name: "Godkend Person 7" });
    approve.focus();
    fireEvent.click(approve);

    await waitFor(() => expect(screen.queryByRole("heading", { name: /Anmodninger om medlemskab/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Søg efter medlemmer" })));
    expect(screen.getByRole("status").textContent).toBe("Person 7 er godkendt");
  });

  it("locks the whole row while an answer is in flight, keeping focus on the button", async () => {
    state.requests = [7];
    state.approveDelay = 300;
    await renderPage();

    const approve = await screen.findByRole("button", { name: "Godkend Person 7" });
    approve.focus();
    fireEvent.click(approve);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Afvis Person 7" }).getAttribute("aria-disabled")).toBe("true"),
    );
    expect(approve.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(approve);
  });

  it("says so when an answer fails, and lets you try again", async () => {
    state.requests = [7];
    state.failApprove = 500;
    await renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Godkend Person 7" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Anmodningen kunne ikke godkendes. Prøv igen.");
    expect(screen.getByRole("button", { name: "Godkend Person 7" }).getAttribute("aria-disabled")).toBeNull();
  });

  it("says the request is already answered, not to try again, when it is gone", async () => {
    state.requests = [7];
    state.failApprove = 404;
    await renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Godkend Person 7" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Anmodningen er allerede besvaret eller trukket tilbage.",
    );
  });

  it("leaves focus alone when you have moved on to another request", async () => {
    state.requests = [7, 8, 9];
    await renderPage();

    const approve = await screen.findByRole("button", { name: "Godkend Person 7" });
    approve.focus();
    fireEvent.click(approve);
    // On to somebody else before the list is read again.
    const elsewhere = screen.getByRole("button", { name: "Afvis Person 9" });
    elsewhere.focus();

    await waitFor(() => expect(screen.queryByText("Person 7")).toBeNull());
    expect(document.activeElement).toBe(elsewhere);
  });

  it("moves focus up to the row above when the bottom one is answered", async () => {
    state.requests = [7, 8];
    await renderPage();

    const approve = await screen.findByRole("button", { name: "Godkend Person 8" });
    approve.focus();
    fireEvent.click(approve);

    await waitFor(() => expect(screen.queryByText("Person 8")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Godkend Person 7" })));
  });

  it("shows nothing, and asks for no queue, when nobody is waiting", async () => {
    await renderPage();

    expect(screen.queryByRole("heading", { name: /Anmodninger om medlemskab/ })).toBeNull();
    expect(state.queueReads).toBe(0);
  });

  it("shows nothing, and asks for no queue, to an ordinary member", async () => {
    state.moderator = false;
    state.requests = [7];
    await renderPage();

    expect(screen.queryByRole("heading", { name: /Anmodninger om medlemskab/ })).toBeNull();
    expect(state.queueReads).toBe(0);
  });
});
