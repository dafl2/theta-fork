import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import AdminReportsPage from "../page";

/**
 * `/admin/reports` — Theta's staff queue of DM reports from people who share
 * no group (OSO-1341): the frozen snapshot, "Markér som behandlet", and the
 * switch "Må ikke skrive til fremmede" on the reported person. Under it, the
 * groups reported to Theta's team (OSO-1527).
 */

vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useMe: () => ({ data: { can: { administerSite: true } }, isLoading: false }),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

const meta = { requestId: "req_test" };
const avatar = { small: null, medium: null, large: null };

let category: string | null = null;
let revoked = false;
let reportedGone = false;
let status: "pending" | "handled" = "pending";
let groupStatus: "pending" | "dismissed" = "pending";
const groupPatches: unknown[] = [];

function groupReport() {
  return {
    id: 21,
    group: { id: 5, slug: "5", name: "Svindelklubben" },
    reason: "spam",
    text: "De sælger falske billetter",
    status: groupStatus,
    createdAt: "2026-11-02T10:00:00Z",
    reportedBy: { id: 8, name: "Olga Offer", username: null, avatar },
    handledBy: null,
    handledAt: null,
    note: null,
    can: { resolve: groupStatus === "pending" },
  };
}
const puts: unknown[] = [];
const patches: unknown[] = [];

function report() {
  return {
    id: 11,
    status,
    createdAt: "2026-11-01T10:00:00Z",
    reason: "Han skriver hele tiden",
    reportedUser: reportedGone ? null : { id: 7, name: "Sofie Spam", username: null, avatar },
    reportedBy: { id: 8, name: "Olga Offer", username: null, avatar },
    messages: [
      { createdAt: "2026-11-01T09:00:00Z", text: "Køb mine ting", pictureDescriptions: ["Et skilt med prisen"] },
    ],
    messageCount: 1,
    handledBy: null,
    handledAt: null,
    note: null,
    can: { resolve: status === "pending" },
    reportedUserStrangersRevoked: revoked,
    category,
  };
}

const server = setupServer(
  http.get("/api/v1/admin/dm-reports", ({ request }) => {
    const wanted = new URL(request.url).searchParams.get("status") ?? "pending";
    const items = wanted === "all" || wanted === status ? [report()] : [];
    return HttpResponse.json({
      data: items,
      page: { nextCursor: null, prevCursor: null, hasMore: false, limit: 20 },
      meta,
    });
  }),
  http.get("/api/v1/admin/dm-reports/counts", () =>
    HttpResponse.json({ data: { pending: status === "pending" ? 1 : 0 }, meta }),
  ),
  http.patch("/api/v1/admin/dm-reports/11", async ({ request }) => {
    patches.push(await request.json());
    status = "handled";
    return HttpResponse.json({ data: report(), meta });
  }),
  http.get("/api/v1/admin/content-reports", () =>
    HttpResponse.json({
      data: [
        {
          id: 31,
          kind: "comment",
          postId: 902,
          permalink: "/grupper/5/opslag/900#kommentar-902",
          group: { id: 5, name: "Svindelklubben" },
          category: "threats",
          text: "Han truer mig",
          createdAt: "2026-11-03T10:00:00Z",
          reportedBy: { id: 8, name: "Olga Offer", username: null, avatar },
        },
      ],
      page: { nextCursor: null, prevCursor: null, hasMore: false, limit: 20 },
      meta,
    }),
  ),
  http.get("/api/v1/admin/group-reports", ({ request }) => {
    const wanted = new URL(request.url).searchParams.get("status") ?? "pending";
    const items = wanted === "all" || wanted === groupStatus ? [groupReport()] : [];
    return HttpResponse.json({ data: items, page: { nextCursor: null, prevCursor: null, hasMore: false, limit: 20 }, meta });
  }),
  http.get("/api/v1/admin/group-reports/counts", () =>
    HttpResponse.json({ data: { pending: groupStatus === "pending" ? 1 : 0 }, meta }),
  ),
  http.patch("/api/v1/admin/group-reports/21", async ({ request }) => {
    groupPatches.push(await request.json());
    groupStatus = "dismissed";
    return HttpResponse.json({ data: groupReport(), meta });
  }),
  http.put("/api/v1/admin/users/7/dm-strangers-revoked", async ({ request }) => {
    const body = (await request.json()) as { revoked: boolean };
    puts.push(body);
    revoked = body.revoked;
    // The person, as the lookup answers it.
    return HttpResponse.json({
      data: { id: 7, name: "Sofie Spam", email: "s@x.test", canInvite: true, invitedBy: null, invitedCount: 0, reviewAccount: false, dmStrangersRevoked: revoked },
      meta,
    });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  revoked = false;
  reportedGone = false;
  category = null;
  status = "pending";
  groupStatus = "pending";
  groupPatches.length = 0;
  puts.length = 0;
  patches.length = 0;
});
afterAll(() => server.close());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<AdminReportsPage />, { wrapper });
}

describe("AdminReportsPage", () => {
  it("shows the frozen snapshot and the pending count", async () => {
    renderPage();
    expect(await screen.findByText("Køb mine ting")).toBeInTheDocument();
    expect(screen.getByText("Han skriver hele tiden")).toBeInTheDocument();
    // A picture's description, frozen with the words (OSO-1339).
    expect(screen.getByText("Et skilt med prisen", { exact: false })).toHaveTextContent(
      "Billede 1 – beskrivelse: Et skilt med prisen",
    );
    // The pending tab carries the count from /admin/dm-reports/counts.
    const messages = screen.getByRole("region", { name: "Beskeder" });
    expect(await within(messages).findByRole("button", { name: /\(1\)/ })).toBeInTheDocument();
  });

  it("switches 'Må ikke skrive til fremmede' on for the reported person", async () => {
    renderPage();
    const toggle = await screen.findByRole("switch", { name: "Må ikke skrive til fremmede" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    await waitFor(() => expect(puts).toEqual([{ revoked: true }]));
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Må ikke skrive til fremmede" })).toHaveAttribute("aria-checked", "true"),
    );
  });

  it("names a deleted account 'Slettet bruger' and offers no switch for it (OSO-1614)", async () => {
    reportedGone = true;
    renderPage();
    expect(await screen.findByText("Olga Offer anmeldte Slettet bruger")).toBeInTheDocument();
    expect(screen.getByText("Køb mine ting")).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Må ikke skrive til fremmede" })).toBeNull();
  });

  it("marks a report handled, and it leaves the pending tab", async () => {
    renderPage();
    await screen.findByText("Køb mine ting");
    const messages = screen.getByRole("region", { name: "Beskeder" });
    fireEvent.click(within(messages).getByRole("button", { name: "Markér anmeldelsen af Sofie Spam som behandlet" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Markér som behandlet" }));
    await waitFor(() => expect(patches).toEqual([{ status: "handled" }]));
    await waitFor(() => expect(screen.queryByText("Køb mine ting")).toBeNull());
  });

  it("lists a reported group with its reason and text, and dismisses it with a note", async () => {
    renderPage();
    const groups = screen.getByRole("region", { name: "Grupper" });
    expect(await within(groups).findByText("Olga Offer anmeldte Svindelklubben")).toBeInTheDocument();
    expect(within(groups).getByText("Spam eller svindel")).toBeInTheDocument();
    expect(within(groups).getByText("De sælger falske billetter")).toBeInTheDocument();
    expect(await within(groups).findByRole("button", { name: /\(1\)/ })).toBeInTheDocument();

    fireEvent.click(within(groups).getByRole("button", { name: "Afvis Olga Offers anmeldelse" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Ikke svindel" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Afvis anmeldelse" }));
    await waitFor(() => expect(groupPatches).toEqual([{ status: "dismissed", note: "Ikke svindel" }]));
    await waitFor(() => expect(within(groups).queryByText("De sælger falske billetter")).toBeNull());
  });

  it("lists a comment reported as illegal: who, where, the category, their words and the way to it, with nothing to close", async () => {
    renderPage();
    const content = screen.getByRole("region", { name: "Ulovligt indhold i opslag og kommentarer" });
    expect(await within(content).findByText("Olga Offer anmeldte en kommentar i Svindelklubben")).toBeInTheDocument();
    expect(within(content).getByText("Trusler eller vold")).toBeInTheDocument();
    expect(within(content).getByText("Han truer mig")).toBeInTheDocument();
    expect(within(content).getByRole("link", { name: "Åbn kommentaren" })).toHaveAttribute(
      "href",
      "/grupper/5/opslag/900#kommentar-902",
    );
    // A plain list until OSO-1595 brings the verdicts: no tabs, no buttons.
    expect(within(content).queryAllByRole("button")).toEqual([]);
  });

  it("says a message report is about illegal content, and which kind", async () => {
    category = "fraud";
    renderPage();
    const messages = screen.getByRole("region", { name: "Beskeder" });
    expect(await within(messages).findByText("Ulovligt indhold: Svindel")).toBeInTheDocument();
  });

  it("says nothing of the kind on an ordinary message report", async () => {
    renderPage();
    const messages = screen.getByRole("region", { name: "Beskeder" });
    expect(await within(messages).findByText("Køb mine ting")).toBeInTheDocument();
    expect(within(messages).queryByText(/Ulovligt indhold/)).toBeNull();
  });
});
