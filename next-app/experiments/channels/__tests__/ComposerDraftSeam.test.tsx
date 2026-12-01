import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostComposer } from "@/components/PostComposer";

// The seam in the shared composer (OSO-869): channel mode draws its own
// trigger — the inline one-line box — through `renderTrigger`, which is told
// the saved draft's first line and can open the dialog with text handed over.
// Nothing about the composer changes for anyone who does not pass it.

vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 1, username: "1", name: "Ida", avatar_template: "/a/{size}/1.png" } }),
}));

const meta = { requestId: "req_test" };
const server = setupServer(
  http.get("/api/v1/groups/:ref", () =>
    HttpResponse.json({ data: { id: 1, name: "Haven", slug: "haven", viewerMembership: { status: "active", role: "member" }, can: { readContent: true } }, meta }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

function renderComposer(renderTrigger?: Parameters<typeof PostComposer>[0]["renderTrigger"]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PostComposer groupId={1} groupSlug="haven" renderTrigger={renderTrigger} />
    </QueryClientProvider>,
  );
}

describe("PostComposer renderTrigger", () => {
  it("is told the saved draft's first line", async () => {
    localStorage.setItem("theta:draft:post:haven", "\nHalvfærdig tanke\nog en linje mere");
    renderComposer(({ draftLine }) => <p>udkast: {draftLine ?? "ingen"}</p>);
    expect(await screen.findByText("udkast: Halvfærdig tanke")).toBeInTheDocument();
  });

  it("opens the dialog with the text handed over", async () => {
    renderComposer(({ openWith }) => <button onClick={() => openWith("Fra kanalen")}>mere</button>);
    fireEvent.click(await screen.findByText("mere"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Fra kanalen");
  });

  it("appends to a saved draft rather than overwrite it", async () => {
    localStorage.setItem("theta:draft:post:haven", "Det gamle udkast");
    renderComposer(({ openWith }) => <button onClick={() => openWith("og det nye")}>mere</button>);
    fireEvent.click(await screen.findByText("mere"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Det gamle udkast");
    expect(dialog).toHaveTextContent("og det nye");
  });

  it("changes nothing without it: the ordinary button", async () => {
    renderComposer();
    expect(await screen.findByRole("button", { name: "Lav et nyt opslag i gruppen" })).toBeInTheDocument();
  });
});
