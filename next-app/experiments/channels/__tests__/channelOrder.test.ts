import { describe, it, expect } from "vitest";
import type { Page, PostCard } from "@theta/api-client";
import { channelOrder } from "../channelOrder";

const post = (id: number, createdAt: string) => ({ id, createdAt }) as unknown as PostCard;
const page = (...items: PostCard[]) => ({ items }) as unknown as Page<PostCard>;

describe("channelOrder", () => {
  it("files a pinned post by when it was written, not first as the feed serves it", () => {
    const pinned = post(1, "2026-01-01T00:00:00Z");
    const pages = [
      page(pinned, post(3, "2026-09-28T10:00:00Z"), post(2, "2026-09-27T10:00:00Z")),
      page(post(0, "2025-12-01T00:00:00Z")),
    ];
    expect(channelOrder(pages).map((p) => p.id)).toEqual([3, 2, 1, 0]);
  });

  it("is empty before anything has loaded", () => {
    expect(channelOrder(undefined)).toEqual([]);
  });
});
