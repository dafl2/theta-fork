import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Broadcast } from "@/lib/api/broadcasts";
import { LocaleProvider } from "@/lib/i18n/client";

vi.mock("@/lib/api/broadcasts", () => ({ getBroadcasts: vi.fn() }));

import { getBroadcasts } from "@/lib/api/broadcasts";
import { BroadcastHistory } from "../BroadcastHistory";

const mocked = vi.mocked(getBroadcasts);

function broadcast(over: Partial<Omit<Broadcast, "id">> & { id: number }): Broadcast {
  return {
    group: { id: 10, slug: "alfa", name: "Alfa" },
    title: null,
    bodyMarkdown: "Hej alle",
    status: "completed",
    targetCount: 4,
    createdCount: 4,
    sentBy: null,
    createdAt: "2026-08-20T10:00:00.000Z",
    ...over,
  } as unknown as Broadcast;
}

function renderHistory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <LocaleProvider locale="en" enabled>
      <QueryClientProvider client={client}>
        <BroadcastHistory slug="alfa" onFollow={() => {}} />
      </QueryClientProvider>
    </LocaleProvider>,
  );
}

beforeEach(() => mocked.mockReset());

describe("BroadcastHistory in English", () => {
  it("labels status, sender, reach and the date in English", async () => {
    mocked.mockResolvedValueOnce({
      items: [broadcast({ id: 1 }), broadcast({ id: 2, status: "processing", createdCount: 1 })],
      nextCursor: null,
      prevCursor: null,
      hasMore: false,
    });
    renderHistory();

    expect(await screen.findByText("Sent")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sent broadcasts" })).toBeInTheDocument();
    expect(screen.getByText("Sending…")).toBeInTheDocument();
    expect(screen.getByText(/^20 August .* · Unknown sender · 4 of 4 subgroups$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Follow" })).toBeInTheDocument();
  });

  it("says so when nothing has been sent", async () => {
    mocked.mockResolvedValueOnce({ items: [], nextCursor: null, prevCursor: null, hasMore: false });
    renderHistory();
    expect(await screen.findByText("No broadcasts have been sent yet.")).toBeInTheDocument();
  });
});
