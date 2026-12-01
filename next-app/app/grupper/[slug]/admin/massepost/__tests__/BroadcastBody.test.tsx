import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/** D14 (OSO-1452): massepost from the top of a tree reaches every level below it. */

const replace = vi.hoisted(() => vi.fn());
const group = vi.hoisted(() => ({ value: null as unknown }));
const subtree = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: group.value, isLoading: false, isError: false }) }));
vi.mock("@/lib/hooks/useGroups", () => ({ useGroupSubtree: (...args: unknown[]) => subtree(...args) }));
vi.mock("@/components/GroupAdminFrame", () => ({ AdminCard: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../BroadcastHistory", () => ({ BroadcastHistory: () => null, broadcastHistoryKey: () => ["h"] }));

import { BroadcastBody } from "../BroadcastBody";

const top = { slug: "horne", name: "Horne Land", depth: 1, subGroupCount: 2, can: { administer: true } };
const row = (id: number, depth: number) => ({ id, slug: String(id), name: `G${id}`, depth, memberCount: 5, baseLocation: null });

function renderBody() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <BroadcastBody slug="horne" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  replace.mockClear();
  subtree.mockReset();
});

describe("massepost over the whole tree", () => {
  it("counts every group below, grandchildren included, from one read", () => {
    group.value = top;
    subtree.mockReturnValue({ data: [row(2, 2), row(3, 3), row(4, 2)], isLoading: false });
    renderBody();
    expect(subtree).toHaveBeenCalledWith("horne", { enabled: true });
    expect(screen.getByRole("button", { name: "Send til 3 grupper" })).toBeInTheDocument();
  });

  it("is not for a group in the middle of a tree, even with sub-groups of its own", () => {
    group.value = { ...top, depth: 2 };
    subtree.mockReturnValue({ data: undefined, isLoading: false });
    renderBody();
    expect(subtree).toHaveBeenCalledWith("horne", { enabled: false });
    expect(replace).toHaveBeenCalledWith("/grupper/horne");
  });
});
