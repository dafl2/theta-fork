import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CommentItem, type ThreadComment } from "../CommentItem";
import { CommentComposer } from "../CommentComposer";
import { OwnAnonymousPost, useNamedReactionCheck } from "../OwnAnonymousPost";

/**
 * OSO-1663 — THE AUTHOR OF AN ANONYMOUS POST, IN ITS OWN THREAD.
 *
 * Their comments there start anonymous, and going named is asked about; an
 * anonymous comment of theirs carries "Forfatter til opslaget" for everybody;
 * and a reaction, which is never anonymous, is asked about once per post.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({
    data: { id: 1, username: "testuser", name: "Test User", avatar_template: "/avatar/{size}/1.png" },
  }),
}));

const server = setupServer();
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

const wrap = (node: ReactNode, own: boolean, byDefault = own, refuse = () => {}) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <OwnAnonymousPost.Provider value={{ own, byDefault, refused: false, refuse }}>{node}</OwnAnonymousPost.Provider>
    </QueryClientProvider>,
  );
};

const anonymousComment = (byAnonymousPostAuthor: boolean) =>
  ({
    id: 55,
    parentId: null,
    author: null,
    authorAffiliation: null,
    isAnonymous: true,
    anonymousAuthorRef: null,
    byAnonymousPostAuthor,
    bodyHtml: "<p>Hej</p>",
    attachments: [],
    createdAt: "2026-08-20T10:00:00.000Z",
    publishedAt: "2026-08-20T10:00:00.000Z",
    editedAt: null,
    reactions: { counts: [], mine: null },
    replyCount: 0,
    depth: 0,
    isHidden: false,
    state: "comment",
    can: {
      edit: false, delete: false, hide: false, unhide: false, react: false, reply: false,
      flag: false, reportIllegal: false, addToDocuments: false, removalNotifiesAuthor: false,
    },
  }) as unknown as ThreadComment;

describe("the Forfatter til opslaget chip", () => {
  it("marks the anonymous post author's anonymous comment, for any reader", () => {
    wrap(<CommentItem comment={anonymousComment(true)} postId={7} groupId={1} currentUserId={2} />, false);
    expect(screen.getByText("Forfatter til opslaget")).toBeTruthy();
  });

  it("is absent on anybody else's anonymous comment", () => {
    wrap(<CommentItem comment={anonymousComment(false)} postId={7} groupId={1} currentUserId={2} />, false);
    expect(screen.queryByText("Forfatter til opslaget")).toBeNull();
  });
});

describe("a reply on your own anonymous post", () => {
  async function send(own: boolean, answer?: "Brug mit navn" | "Annullér") {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post("/api/v1/posts/:id/comments", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ data: { id: 99 }, meta: { requestId: "req_test" } }, { status: 201 });
      }),
    );
    wrap(<CommentComposer postId={7} parentId={55} groupId={1} currentUserId={1} />, own);
    if (answer) {
      const toggle = screen.getByRole("switch", { name: "Kommenter anonymt" });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      // The switch is described by the line saying why it is on.
      expect(document.getElementById(toggle.getAttribute("aria-describedby")!)?.textContent).toBe(
        "Du skriver anonymt, fordi opslaget er anonymt.",
      );
      fireEvent.click(toggle);
      // Asked first, and nothing changes until it is answered.
      expect(screen.getByText("Kommentér med dit navn?")).toBeTruthy();
      expect(screen.getByText("Så kan andre se, at du skrev opslaget.")).toBeTruthy();
      fireEvent.click(screen.getAllByRole("button", { name: answer }).at(-1)!);
      expect(screen.queryByText("Kommentér med dit navn?")).toBeNull();
    }
    const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
    editor.textContent = "Tak for svarene";
    fireEvent.input(editor);
    fireEvent.click(screen.getByLabelText("Send svar"));
    await waitFor(() => expect(body).not.toBeNull());
    return body!;
  }

  it("is anonymous unless turned off, and says why", async () => {
    const body = await send(true);
    expect(screen.queryByText("Du skriver anonymt, fordi opslaget er anonymt.")).toBeTruthy();
    expect(body.isAnonymous).toBe(true);
  });

  it("goes named only after the question is answered", async () => {
    const body = await send(true, "Brug mit navn");
    // A named comment carries no flag at all (`useCreateComment`).
    expect(body.isAnonymous).toBeUndefined();
  });

  it("stays anonymous when the question is cancelled", async () => {
    const body = await send(true, "Annullér");
    expect(screen.getByRole("switch").getAttribute("aria-checked")).toBe("true");
    expect(body.isAnonymous).toBe(true);
  });

  it("stays named, with no switch, on anybody else's post", async () => {
    const body = await send(false);
    expect(screen.queryByTitle("Slå anonymt fra")).toBeNull();
    expect(screen.queryByTitle("Kommenter anonymt")).toBeNull();
    expect(body.isAnonymous).toBeUndefined();
  });
});

describe("a reply on your own anonymous post where anonymity is not to be had", () => {
  const LINE = "Gruppen tillader ikke længere anonyme kommentarer. Din kommentar vises med dit navn.";

  it("says the reply carries the name, and asks on the first send", async () => {
    const sent: Record<string, unknown>[] = [];
    server.use(
      http.post("/api/v1/posts/:id/comments", async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ data: { id: 99 }, meta: { requestId: "req_test" } }, { status: 201 });
      }),
    );
    wrap(<CommentComposer postId={70} parentId={55} groupId={1} currentUserId={1} />, true, false);
    expect(screen.queryByRole("switch")).toBeNull();
    const line = screen.getByText(LINE);
    expect(screen.getByLabelText("Send svar").getAttribute("aria-describedby")).toBe(line.id);

    const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
    editor.textContent = "Tak for svarene";
    fireEvent.input(editor);
    fireEvent.click(screen.getByLabelText("Send svar"));
    expect(screen.getByText("Kommentér med dit navn?")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Annullér" }).at(-1)!);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent).toEqual([]);

    fireEvent.click(screen.getByLabelText("Send svar"));
    fireEvent.click(screen.getByRole("button", { name: "Brug mit navn" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.isAnonymous).toBeUndefined();
  });

  it("a refusal in a reply box reaches the card, so no other box offers anonymity again", async () => {
    server.use(
      http.post("/api/v1/posts/:id/comments", () =>
        HttpResponse.json(
          { error: { code: "anonymousNotAllowed", message: "x" }, meta: { requestId: "req_test" } },
          { status: 422 },
        ),
      ),
    );
    const refuse = vi.fn();
    wrap(<CommentComposer postId={71} parentId={55} groupId={1} currentUserId={1} />, true, true, refuse);
    const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
    editor.textContent = "Tak for svarene";
    fireEvent.input(editor);
    fireEvent.click(screen.getByLabelText("Send svar"));
    const line = await screen.findByText(LINE);
    expect(line.getAttribute("role")).toBe("alert");
    expect(refuse).toHaveBeenCalled();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("a reaction on your own anonymous post", () => {
  function Harness({ postId, own, mine, react }: { postId: number; own: boolean; mine: string[]; react: (e: string) => void }) {
    const check = useNamedReactionCheck(postId, own, mine.map((emoji) => ({ emoji, mine: true })), react);
    return (
      <>
        <button onClick={() => check.react("👍")}>👍</button>
        {check.dialog}
      </>
    );
  }

  it("asks once per post before the name goes on it", () => {
    const react = vi.fn();
    const { unmount } = render(<Harness postId={301} own mine={[]} react={react} />);
    fireEvent.click(screen.getByText("👍"));
    expect(react).not.toHaveBeenCalled();
    expect(screen.getByText("Reagér med dit navn?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reagér" }));
    expect(react).toHaveBeenCalledWith("👍", undefined);
    unmount();

    // Answered for this post: the next reaction goes straight through.
    render(<Harness postId={301} own mine={[]} react={react} />);
    fireEvent.click(screen.getByText("👍"));
    expect(react).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Reagér med dit navn?")).toBeNull();
  });

  it("sends nothing when the question is cancelled", () => {
    const react = vi.fn();
    render(<Harness postId={302} own mine={[]} react={react} />);
    fireEvent.click(screen.getByText("👍"));
    fireEvent.click(screen.getByRole("button", { name: "Annullér" }));
    expect(react).not.toHaveBeenCalled();
  });

  it("does not ask to take a reaction off, nor on anybody else's post", () => {
    const react = vi.fn();
    const { unmount } = render(<Harness postId={303} own mine={["👍"]} react={react} />);
    fireEvent.click(screen.getByText("👍"));
    unmount();
    render(<Harness postId={304} own={false} mine={[]} react={react} />);
    fireEvent.click(screen.getByText("👍"));
    expect(react).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Reagér med dit navn?")).toBeNull();
  });
});
