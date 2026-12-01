import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Suspense, act } from "react";
import { ThetaError } from "@theta/api-client";

/**
 * An event post's own page: the way back goes to the EVENT, the post is the
 * card, and the right column is the event's box. A post the server refuses is
 * "findes ikke", with the way back to the event.
 */

const state = vi.hoisted(() => ({ post: undefined as unknown, error: null as unknown }));

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useNotifications", () => ({ useMarkOpenedRead: () => {} }));
vi.mock("@/lib/hooks/useEvents", () => ({
  useV1EventPost: () => ({ data: state.post, error: state.error }),
  useV1Event: () => ({
    data: { id: 29, title: "Nose work", startsAt: "2026-10-10T16:20:00Z", endsAt: null, location: "Hallen", groups: [{ id: 1, name: "Theas fester", slug: "theas-fester" }], can: { commentWithAttachment: true } },
  }),
}));
vi.mock("@/components/PostCard", () => ({ PostCard: ({ post }: { post: { bodyText: string } }) => <article>{post.bodyText}</article> }));

const { default: EventPostPage } = await import("../page");

async function renderPage() {
  await act(async () => {
    render(
      <Suspense>
        <EventPostPage params={Promise.resolve({ id: "29", postId: "57258" })} />
      </Suspense>,
    );
  });
}

describe("an event post's own page", () => {
  it("shows the post, a way back to the event, and the event's box", async () => {
    state.post = { id: 57258, bodyText: "iuoiu", excerpt: "iuoiu" };
    state.error = null;
    await renderPage();

    expect(screen.getByText("iuoiu")).toBeDefined();
    expect(screen.getByRole("link", { name: "Diskussionen" }).getAttribute("href")).toBe("/begivenheder/29");
    expect(screen.getByRole("link", { name: "Nose work" }).getAttribute("href")).toBe("/begivenheder/29");
  });

  it("says the post is not there when the server refuses it, with the way back to the event", async () => {
    state.post = undefined;
    state.error = new ThetaError({ status: 404, code: "notFound", title: "Not found" } as never);
    await renderPage();

    expect(screen.getByText(/Opslaget findes ikke/)).toBeDefined();
    expect(screen.getByRole("link", { name: "Begivenheden" }).getAttribute("href")).toBe("/begivenheder/29");
  });
});
