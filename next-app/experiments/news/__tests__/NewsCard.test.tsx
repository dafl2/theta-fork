import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import type { NewsItem } from "@theta/api-client";
import { LocaleProvider } from "@/lib/i18n/client";
import { NewsCard } from "../NewsCard";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const useMyGroups = vi.fn(() => ({ data: [], isLoading: false }));
vi.mock("@/lib/hooks/useMyGroups", () => ({ useMyGroups: () => useMyGroups() }));

const item: NewsItem = {
  id: 1,
  sourceId: "dr",
  url: "https://dr.dk/a",
  title: "En overskrift",
  summary: "Et resumé",
  imageUrl: null,
  publishedAt: "2026-09-28T08:00:00Z",
  updatedAt: null,
};

const en = ({ children }: { children: ReactNode }) => (
  <LocaleProvider locale="en" enabled>
    {children}
  </LocaleProvider>
);

describe("NewsCard", () => {
  it("renders its own words in English, and the article as written", () => {
    render(<NewsCard item={item} sourceName="DR" onFewerFrom={() => {}} />, { wrapper: en });
    expect(screen.getByText(/· news ·/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Share in a group" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fewer from DR" })).toBeInTheDocument();
    // Content is not translated.
    expect(screen.getByText("En overskrift")).toBeInTheDocument();
    expect(screen.getByText("Et resumé")).toBeInTheDocument();
  });

  it("is Danish without a provider", () => {
    render(<NewsCard item={item} sourceName="DR" onFewerFrom={() => {}} />);
    expect(screen.getByRole("button", { name: "Del i en gruppe" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Færre fra DR" })).toBeInTheDocument();
  });

  it("mounts the share dialog only once asked, so a card does not read the groups", () => {
    useMyGroups.mockClear();
    render(<NewsCard item={item} sourceName="DR" onFewerFrom={() => {}} />);
    expect(useMyGroups).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Del i en gruppe" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(useMyGroups).toHaveBeenCalled();
  });
});
