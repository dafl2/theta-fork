import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import DecisionClient from "../[id]/DecisionClient";

/** The decision page in English; the rule's title and the excerpt stay as written. */

vi.mock("@/lib/hooks/useNotifications", () => ({
  useNotification: () => ({
    data: {
      id: 7,
      createdAt: "2026-09-10T10:00:00.000Z",
      text: "…",
      href: "/afgoerelser/7",
      template: {
        key: "post_rejected",
        params: { removal: "deleted", isComment: true, rulePosition: 2, ruleTitle: "Ingen reklamer", reviewNote: "Uden link" },
      },
      excerpt: "Køb billige solbriller",
      group: { id: 3, slug: "albumklubben", name: "Albumklubben" },
      postId: 42,
      commentId: 99,
    },
    isLoading: false,
    isError: false,
  }),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

describe("DecisionClient in English", () => {
  it("explains a deleted comment in English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <DecisionClient id="7" />
      </LocaleProvider>,
    );

    expect(screen.getByRole("heading", { name: "Your comment has been deleted" })).toBeInTheDocument();
    expect(screen.getByText("Rule 2 — Ingen reklamer")).toBeInTheDocument();
    expect(screen.getByText("The moderator's note: Uden link")).toBeInTheDocument();
    expect(screen.getByText(/you're welcome to write it again/)).toBeInTheDocument();
    expect(screen.getByText("The comment has been deleted and can no longer be seen.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Albumklubben" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Notifications" })).toHaveLength(1);
  });
});
