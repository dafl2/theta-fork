import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import WritePostPage from "@/app/grupper/[slug]/skriv/page";

// The seam in the full-page composer (OSO-855): the post page sends an active
// member on to the channel with the post's OWN thread open — on a phone a
// full-screen thread of one post. Slack shows the channel with the new post at
// the bottom, so in channel mode a member lands there instead.

const nav = vi.hoisted(() => ({ mode: false, push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => "/grupper/haven/skriv",
}));
vi.mock("@/experiments/channels/mode", async (orig) => ({
  ...(await orig<typeof import("@/experiments/channels/mode")>()),
  useChannelMode: () => nav.mode,
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 1, username: "1", name: "Ida", avatar_template: "/a/{size}/1.png" } }),
}));

const meta = { requestId: "req_test" };
let status = "active";
const server = setupServer(
  http.get("/api/v1/groups/:ref", () =>
    HttpResponse.json({
      data: {
        id: 1,
        name: "Haven",
        slug: "haven",
        allowAnonymousPosts: false,
        viewerMembership: { status, role: "member" },
        can: { createPost: true },
      },
      meta,
    }),
  ),
  http.post("/api/v1/groups/:ref/posts", () => HttpResponse.json({ data: { id: 42 }, meta }, { status: 201 })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  nav.push.mockReset();
  nav.mode = false;
  status = "active";
  localStorage.clear();
});
afterAll(() => server.close());

async function post() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    render(
      <QueryClientProvider client={qc}>
        <Suspense fallback={null}>
          <WritePostPage params={Promise.resolve({ slug: "haven" })} searchParams={Promise.resolve({})} />
        </Suspense>
      </QueryClientProvider>,
    );
  });
  await waitFor(() => expect(document.querySelector(".theta-rich-text-input")).not.toBeNull());
  const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
  editor.textContent = "Hej haven";
  fireEvent.input(editor);
  fireEvent.click(screen.getAllByText("Slå op").find((el) => el.tagName === "BUTTON")!);
  await waitFor(() => expect(nav.push).toHaveBeenCalled());
}

describe("/grupper/{slug}/skriv after posting", () => {
  it("goes to the post in normal mode", async () => {
    await post();
    expect(nav.push).toHaveBeenCalledWith("/grupper/haven/opslag/42");
  });

  it("goes to the channel, no thread open, for a member in channel mode", async () => {
    nav.mode = true;
    await post();
    expect(nav.push).toHaveBeenCalledWith("/gruppe-kanal/haven");
  });

  it("goes to the post for someone who is not an active member, even in channel mode", async () => {
    nav.mode = true;
    status = "pending";
    await post();
    expect(nav.push).toHaveBeenCalledWith("/grupper/haven/opslag/42");
  });
});
