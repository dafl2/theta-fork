import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { Suspense, type ReactNode } from "react";
import { LocaleProvider } from "@/lib/i18n/client";

/** The admin member list in English: section headings, status chips, dates. */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

import MedlemmerPage from "../medlemmer/page";

const GROUP = {
  id: 1,
  slug: "alfa",
  name: "Alfa",
  memberCount: 1,
  parentGroup: null,
  ancestors: [],
  depth: 1,
  audience: null,
  subGroupCount: 0,
  can: { readContent: true, moderate: true, administer: true },
};

function membership(id: number, name: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    groupId: 1,
    user: { id, name, avatar: { small: "", medium: "", large: "" } },
    role: "member",
    status,
    isInherited: false,
    inheritedFrom: null,
    banReason: null,
    bannedUntil: null,
    can: { ban: false, expel: false, changeRole: false },
    ...extra,
  };
}

const server = setupServer(
  http.get("*/api/v1/groups/alfa", () => HttpResponse.json({ data: GROUP, meta: { requestId: "r" } })),
  http.get("*/api/v1/groups/alfa/members", () =>
    HttpResponse.json({
      data: [
        membership(1, "Aktivt Medlem", "active"),
        membership(2, "Ansøger", "pending"),
        membership(3, "Suspenderet Person", "banned", { bannedUntil: "2030-01-15T12:00:00.000Z" }),
      ],
      page: { nextCursor: null, prevCursor: null, hasMore: false },
      meta: { requestId: "r" },
    }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("Medlemmer (admin) in English", () => {
  it("names the sections, statuses and roles in English", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function wrapper({ children }: { children: ReactNode }) {
      return (
        <LocaleProvider locale="en" enabled>
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        </LocaleProvider>
      );
    }
    await act(async () => {
      render(
        <Suspense fallback={null}>
          <MedlemmerPage params={Promise.resolve({ slug: "alfa" })} />
        </Suspense>,
        { wrapper },
      );
    });

    const members = (await screen.findByRole("heading", { name: "Active members", level: 2 })).closest("section")!;
    expect(within(members).getByText("Aktivt Medlem")).toBeInTheDocument();
    expect(within(members).getByText("Member")).toBeInTheDocument();
    expect(within(members).getByText("1 member")).toBeInTheDocument();

    const waiting = screen.getByRole("heading", { name: "Invitations and requests" }).closest("section")!;
    expect(within(waiting).getByText("Awaiting approval")).toBeInTheDocument();

    const removed = screen.getByRole("heading", { name: "Banned and expelled" }).closest("section")!;
    expect(within(removed).getByText("Suspended")).toBeInTheDocument();
    expect(within(removed).getByText("Until 15/01/2030")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /Export CSV/ })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search members...")).toBeInTheDocument();
  });
});
