import { describe, it, expect, vi, beforeEach } from "vitest";
import { isValidElement, type ReactElement } from "react";
import SinglePostPage from "@/app/grupper/[slug]/opslag/[id]/page";
import { ChannelModeRedirect } from "../ChannelModeRedirect";

/**
 * The post page's channel-mode seam: which readers of `/grupper/x/opslag/N`
 * are sent to the channel with the thread open. The redirect itself (mode on,
 * signed in, hash kept) is `ChannelModeRedirect.test.tsx`'s.
 */
let group: { viewerMembership?: { status: string } } | null = null;
let post: { id: number } | null = null;
vi.mock("@/lib/api/server-reads", () => ({
  loadGroup: vi.fn(async () => group),
  loadPost: vi.fn(async () => post),
}));
vi.mock("@/app/grupper/[slug]/opslag/[id]/SinglePostClient", () => ({ default: () => null }));

const render = (id = "7") =>
  SinglePostPage({ params: Promise.resolve({ slug: "haven", id }) }) as Promise<ReactElement<{ to?: string }>>;

beforeEach(() => {
  group = { viewerMembership: { status: "active" } };
  post = { id: 7 };
});

describe("post page in channel mode", () => {
  it("sends a member to the channel with the post's thread open", async () => {
    const el = await render();
    expect(isValidElement(el) && el.type).toBe(ChannelModeRedirect);
    expect(el.props.to).toBe("/gruppe-kanal/haven?traad=7");
  });

  it("keeps the post page for a reader who is not a member", async () => {
    group = { viewerMembership: { status: "pending" } };
    expect((await render()).type).not.toBe(ChannelModeRedirect);
  });

  it("keeps the post page — and its \"findes ikke\" — when the post did not resolve", async () => {
    post = null;
    expect((await render()).type).not.toBe(ChannelModeRedirect);
    expect((await render("7abc")).type).not.toBe(ChannelModeRedirect);
  });
});
