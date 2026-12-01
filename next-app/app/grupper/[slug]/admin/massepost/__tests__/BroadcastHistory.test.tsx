import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Broadcast } from "@/lib/api/broadcasts";

vi.mock("@/lib/api/broadcasts", () => ({ getBroadcasts: vi.fn() }));

import { getBroadcasts } from "@/lib/api/broadcasts";
import { BroadcastHistory, firstLine } from "../BroadcastHistory";

const mocked = vi.mocked(getBroadcasts);

// Ids on the wire are branded (`EntityId<"broadcast">`), so a literal takes
// the same double cast the other v1 fixtures use.
function broadcast(over: Partial<Omit<Broadcast, "id">> & { id: number }): Broadcast {
  return {
    group: { id: 10, slug: "alfa", name: "Alfa" },
    title: null,
    bodyMarkdown: "Hej alle\n\nMere tekst",
    status: "completed",
    targetCount: 4,
    createdCount: 4,
    sentBy: { id: 3, name: "Ida", avatar: { small: "", medium: "", large: "" } },
    createdAt: "2026-08-20T10:00:00.000Z",
    ...over,
  } as unknown as Broadcast;
}

function page(items: Broadcast[], nextCursor: string | null) {
  return { items, nextCursor, prevCursor: null, hasMore: nextCursor !== null };
}

function renderHistory(onFollow?: (id: number) => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BroadcastHistory slug="alfa" onFollow={onFollow} />
    </QueryClientProvider>,
  );
}

beforeEach(() => mocked.mockReset());

describe("BroadcastHistory", () => {
  it("renders one row per broadcast with when, who, reach and the first body line", async () => {
    mocked.mockResolvedValueOnce(
      page([broadcast({ id: 1 }), broadcast({ id: 2, title: "Sommerfest", createdCount: 2, status: "failed" })], null),
    );
    renderHistory();

    // Row 1 has no title so the body line is its heading; row 2's title leads
    // and the body line follows underneath — two occurrences, one per row.
    expect(await screen.findAllByText("Hej alle")).toHaveLength(2);
    expect(screen.getByText(/Ida · 4 af 4 undergrupper/)).toBeInTheDocument();
    expect(screen.getByText(/Ida · 2 af 4 undergrupper/)).toBeInTheDocument();
    expect(screen.getByText("Sommerfest")).toBeInTheDocument();
    expect(screen.getByText("Sendt")).toBeInTheDocument();
    expect(screen.getByText("Fejlede")).toBeInTheDocument();
    expect(screen.queryByText("Vis flere")).not.toBeInTheDocument();
  });

  it("appends the next page on 'Vis flere', passing the cursor the first page named", async () => {
    mocked
      .mockResolvedValueOnce(page([broadcast({ id: 1, bodyMarkdown: "Første" })], "c1"))
      .mockResolvedValueOnce(page([broadcast({ id: 2, bodyMarkdown: "Anden" })], null));
    renderHistory();

    expect(await screen.findByText("Første")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Vis flere"));

    expect(await screen.findByText("Anden")).toBeInTheDocument();
    expect(screen.getByText("Første")).toBeInTheDocument();
    expect(mocked).toHaveBeenNthCalledWith(1, "alfa", { cursor: null });
    expect(mocked).toHaveBeenNthCalledWith(2, "alfa", { cursor: "c1" });
    await waitFor(() => expect(screen.queryByText("Vis flere")).not.toBeInTheDocument());
  });

  it("offers to follow a broadcast that is still running, and only that one", async () => {
    const onFollow = vi.fn();
    mocked.mockResolvedValueOnce(
      page([broadcast({ id: 7, status: "processing", createdCount: 1 }), broadcast({ id: 8 })], null),
    );
    renderHistory(onFollow);

    const follow = await screen.findAllByText("Følg");
    expect(follow).toHaveLength(1);
    fireEvent.click(follow[0]);
    expect(onFollow).toHaveBeenCalledWith(7);
  });

  it("says so when nothing has been sent", async () => {
    mocked.mockResolvedValueOnce(page([], null));
    renderHistory();
    expect(await screen.findByText("Der er ikke sendt masseopslag endnu.")).toBeInTheDocument();
  });
});

describe("firstLine", () => {
  it("skips leading blank lines and trims", () => {
    expect(firstLine("\n  \n  Hej  \nmere")).toBe("Hej");
    expect(firstLine("")).toBe("");
  });
});
