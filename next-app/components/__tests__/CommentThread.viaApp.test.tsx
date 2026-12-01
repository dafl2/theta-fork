import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CommentThread } from "../CommentThread";
import type { ThreadComment } from "../CommentItem";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: null }) }));
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { user: vi.fn(), userMessaging: vi.fn() },
  dataOf: vi.fn(),
  pageOf: vi.fn(),
}));

function comment(id: number, body: string, viaApp: unknown): ThreadComment {
  return {
    id,
    parentId: null,
    author: { id: 100 + id, name: `Bruger ${id}`, avatar: { small: "", medium: "", large: "" } },
    authorAffiliation: null,
    isAnonymous: false,
    anonymousAuthorRef: null,
    viaApp,
    bodyHtml: `<p>${body}</p>`,
    attachments: [],
    createdAt: `2026-08-20T10:0${id}:00.000Z`,
    editedAt: null,
    reactions: { counts: [], mine: null },
    replyCount: 0,
    depth: 0,
    isHidden: false,
    can: { edit: false, delete: false, hide: false, unhide: false, react: false, reply: false, flag: false },
  } as unknown as ThreadComment;
}

describe("CommentThread via <app>", () => {
  function show(comments: ThreadComment[]) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <CommentThread comments={comments} postId={1} groupId={1} />
      </QueryClientProvider>,
    );
  }

  it("shows 'via <App>' on a comment a person wrote through an app, and none on a plain one", () => {
    show([
      comment(1, "Fra en app", { name: "Vores DN", logoUrl: null, postedAsApp: false }),
      comment(3, "Almindelig", null),
    ]);
    expect(screen.getAllByText(/Vores DN/).length).toBeGreaterThan(0);
    // The person stays the author, linked to their profile.
    expect(screen.getByText("Bruger 1").closest("a")).toHaveAttribute("href", "/profil/101");
  });

  it("draws a comment the app wrote as itself as the app: its name, plain, no profile link, no AI badge or transcript", () => {
    const own = comment(2, "Fra appen selv", { name: "Albumklubben", logoUrl: null, postedAsApp: true });
    (own as unknown as { author: Record<string, unknown> }).author = {
      id: 102,
      name: "Albumklubben-bot",
      avatar: { small: "", medium: "", large: "" },
      isBot: true,
    };
    show([own]);
    const name = screen.getByText("Albumklubben");
    expect(name.tagName).toBe("SPAN");
    expect(name.closest("a")).toBeNull();
    expect(name).toHaveAttribute("title", "Kommentaren er skrevet af Albumklubben");
    expect(screen.queryByText("Albumklubben-bot")).toBeNull();
    expect(document.querySelector('a[href="/profil/102"]')).toBeNull();
    expect(screen.queryByText("AI")).toBeNull();
    expect(screen.queryByRole("button", { name: /Se hvordan|See how/ })).toBeNull();
    // ViaAppChip says nothing: the app IS the author.
    expect(screen.queryByText(/via Albumklubben/)).toBeNull();
  });
});
