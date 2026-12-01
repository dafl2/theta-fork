import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import SearchPage from "../page";

/** /soeg in English: the box, the empty answer and the tab title. */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams("q=nabo"),
}));
vi.mock("@/lib/hooks/useSiteSearch", () => ({
  useSiteSearch: () => ({ results: [], isSearching: false, hasMore: false, isLoadingMore: false, loadMore: vi.fn() }),
}));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({}) }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: null, isPending: false }) }));
const titles: (string | null | undefined)[] = [];
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: (t?: string | null) => titles.push(t) }));

describe("/soeg in English", () => {
  it("speaks English around the query, which stays as typed", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <SearchPage />
      </LocaleProvider>,
    );

    expect(screen.getByPlaceholderText("Search groups, posts, events and people")).toHaveValue("nabo");
    expect(screen.getByText("No results for “nabo”")).toBeInTheDocument();
    expect(titles).toContain("Search");
  });
});
