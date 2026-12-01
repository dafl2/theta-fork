import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";

/**
 * "GODKEND ALLE" (OSO-1476): one button over the queue, an inline question,
 * then the row's own approve once per approvable row. A row somebody else
 * answered meanwhile is not a failure; a real failure is said under the bar.
 */

import { AdminQueue } from "../AdminQueue";

const meta = { requestId: "req_test" };
const page = { nextCursor: null, prevCursor: null, hasMore: false };

const member = (id: number, name: string, approve = true) => ({
  user: { id, name, avatar: { small: null, medium: null, large: null } },
  status: "pending",
  role: "member",
  createdAt: "2024-01-01T00:00:00.000Z",
  joinedAt: null,
  isFavourite: false,
  notifyOnFlags: false,
  applicationAnswers: null,
  viaEvent: null,
  can: { approve, reject: true, ban: false, expel: false, changeRole: false, readApplicationAnswers: false },
});

let waiting: ReturnType<typeof member>[] = [];
let approved: number[] = [];
/** userId → the status its approve answers with, when not 200. */
let refuse: Record<number, number> = {};

const server = setupServer(
  http.get("*/api/v1/groups/alfa/members", () => HttpResponse.json({ data: waiting, page, meta })),
  http.get("*/api/v1/groups/*", () => HttpResponse.json({ data: null, meta }, { status: 404 })),
  http.get("*/api/v1/groups", () => HttpResponse.json({ data: [], page, meta })),
  http.post("*/api/v1/groups/alfa/members/:userId/approve", ({ params }) => {
    const userId = Number(params.userId);
    const status = refuse[userId];
    if (status) {
      return HttpResponse.json(
        { type: "about:blank", title: "nope", status, code: status === 404 ? "notFound" : "internalError" },
        { status },
      );
    }
    approved.push(userId);
    waiting = waiting.filter((m) => m.user.id !== userId);
    return HttpResponse.json({ data: { ...member(userId, "x"), status: "active" }, meta });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterAll(() => server.close());
afterEach(() => server.resetHandlers());

let queryClient: QueryClient;
beforeEach(() => {
  approved = [];
  refuse = {};
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("Godkend alle", () => {
  it("asks inline with the count, then approves every approvable row", async () => {
    waiting = [member(1, "Ane"), member(2, "Bo"), member(3, "Cia"), member(4, "Dan", false)];
    render(<AdminQueue groupRef="alfa" />, { wrapper });

    fireEvent.click(await screen.findByRole("button", { name: "Godkend alle" }));
    // Only the three the viewer may approve are counted, and no dialog opens.
    expect(screen.getByText("Godkend 3 anmodninger?")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The row buttons stay.
    expect(screen.getByRole("button", { name: "Godkend Ane" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Godkend 3" }));
    await waitFor(() => expect(approved).toEqual([1, 2, 3]));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Godkend Ane" })).toBeNull());
    expect(screen.getByRole("status").textContent).toBe("3 anmodninger er godkendt");
  });

  it("says one approved request in the singular", async () => {
    waiting = [member(1, "Ane"), member(2, "Bo")];
    // Bo was answered by somebody else meanwhile: not a failure, not approved here.
    refuse = { 2: 404 };
    render(<AdminQueue groupRef="alfa" />, { wrapper });

    fireEvent.click(await screen.findByRole("button", { name: "Godkend alle" }));
    fireEvent.click(screen.getByRole("button", { name: "Godkend 2" }));

    await waitFor(() => expect(approved).toEqual([1]));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1 anmodning er godkendt"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Fortryd goes back without approving anybody", async () => {
    waiting = [member(1, "Ane"), member(2, "Bo")];
    render(<AdminQueue groupRef="alfa" />, { wrapper });

    fireEvent.click(await screen.findByRole("button", { name: "Godkend alle" }));
    fireEvent.click(screen.getByRole("button", { name: "Fortryd" }));
    expect(await screen.findByRole("button", { name: "Godkend alle" })).toBeTruthy();
    expect(approved).toEqual([]);
  });

  it("is not shown for a single request", async () => {
    waiting = [member(1, "Ane")];
    render(<AdminQueue groupRef="alfa" />, { wrapper });
    await screen.findByRole("button", { name: "Godkend Ane" });
    expect(screen.queryByRole("button", { name: "Godkend alle" })).toBeNull();
  });

  it("goes on past a failure and says how many did not go; an answered row is not one", async () => {
    waiting = [member(1, "Ane"), member(2, "Bo"), member(3, "Cia")];
    refuse = { 1: 404, 2: 500 };
    render(<AdminQueue groupRef="alfa" />, { wrapper });

    fireEvent.click(await screen.findByRole("button", { name: "Godkend alle" }));
    fireEvent.click(screen.getByRole("button", { name: "Godkend 3" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "1 anmodning kunne ikke godkendes. Prøv igen.",
    );
    expect(approved).toEqual([3]);
  });
});
