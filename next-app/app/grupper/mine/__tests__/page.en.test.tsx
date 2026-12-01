import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { LocaleProvider } from "@/lib/i18n/client";

/** /grupper/mine in English: the page's own text and the member count. */

vi.mock("next/navigation", () => ({
  usePathname: () => "/grupper/mine",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const titles: (string | undefined)[] = [];
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: (t?: string) => titles.push(t) }));

import MineGrupperPage from "../page";

const server = setupServer(
  http.get("*/api/v1/groups", () =>
    HttpResponse.json({
      data: [
        { id: 1, slug: "albumklubben", name: "Albumklubben", coverImageUrl: null, memberCount: 7, isFavourite: false },
        { id: 2, slug: "vitser", name: "Vitser", coverImageUrl: null, memberCount: 1, isFavourite: false },
      ],
      page: { nextCursor: null, prevCursor: null, hasMore: false },
      meta: { requestId: "t" },
    }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function draw() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <LocaleProvider locale="en" enabled>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </LocaleProvider>
    );
  }
  return render(<MineGrupperPage />, { wrapper });
}

describe("/grupper/mine in English", () => {
  it("speaks English around the group names, which stay as written", async () => {
    draw();

    expect(await screen.findByRole("link", { name: /Albumklubben/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "My groups" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explore groups" })).toBeInTheDocument();
    expect(screen.getByText("7 members")).toBeInTheDocument();
    expect(screen.getByText("1 member")).toBeInTheDocument();
    expect(titles).toContain("My groups");

    fireEvent.change(screen.getByRole("textbox", { name: "Search your groups" }), {
      target: { value: "strik" },
    });
    expect(screen.getByText("None of your groups is called “strik”.")).toBeInTheDocument();
  });
});
