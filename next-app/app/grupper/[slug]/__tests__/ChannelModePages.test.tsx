import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement } from "react";
import type { Group } from "@theta/api-client";
import { ChannelModeRedirect } from "@/experiments/channels/ChannelModeRedirect";

/**
 * The group's Diskussion tab and a post's page send a member with channel
 * mode on to the channel (OSO-855). Only a member: an admin of a group above,
 * whose membership here is the parent's (`isInherited`), gets no composer and
 * no Bliv medlem in the channel, so keeps the group page (OSO-1513).
 */
let group: Group | null = null;
vi.mock("@/lib/api/server-reads", () => ({
  loadGroup: async () => group,
  loadGroupPosts: async () => null,
  loadPost: async () => ({ id: 7 }),
}));
vi.mock("../GroupFeedClient", () => ({ default: () => null }));
vi.mock("../opslag/[id]/SinglePostClient", () => ({ default: () => null }));

import GroupFeedPage from "../(diskussion)/page";
import SinglePostPage from "../opslag/[id]/page";

const withMembership = (viewerMembership: Partial<NonNullable<Group["viewerMembership"]>>) =>
  ({ slug: "udvalg", can: { readContent: true }, viewerMembership }) as unknown as Group;

const pages = {
  discussion: () => GroupFeedPage({ params: Promise.resolve({ slug: "udvalg" }) }),
  post: () => SinglePostPage({ params: Promise.resolve({ slug: "udvalg", id: "7" }) }),
};

beforeEach(() => {
  group = null;
});

describe.each(Object.entries(pages))("the %s page in channel mode", (_, page) => {
  it("goes to the channel for a member", async () => {
    group = withMembership({ status: "active", role: "member" });
    expect(((await page()) as ReactElement).type).toBe(ChannelModeRedirect);
  });

  it("stays for an inherited admin, who is not in the group", async () => {
    group = withMembership({ status: "active", role: "admin", isInherited: true });
    expect(((await page()) as ReactElement).type).not.toBe(ChannelModeRedirect);
  });
});
