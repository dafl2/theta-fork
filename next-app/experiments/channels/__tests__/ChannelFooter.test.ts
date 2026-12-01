import { describe, it, expect } from "vitest";
import type { PostCard } from "@theta/api-client";
import { repliersOf } from "../ChannelFooter";

const person = (id: number) => ({ id, name: `P${id}`, avatar: { small: "" } });
const comment = (id: number, authorId: number | null, isAnonymous = false) =>
  ({ id, author: authorId == null ? null : person(authorId), isAnonymous }) as unknown;

describe("repliersOf", () => {
  it("takes the latest distinct repliers, skipping anonymous ones", () => {
    const comments = [comment(1, 7), comment(2, 8), comment(3, null, true), comment(4, 7), comment(5, 9)];
    expect(repliersOf(comments as PostCard["comments"]).map((u) => u.id)).toEqual([9, 7, 8]);
  });

  it("stops at the limit", () => {
    const comments = [1, 2, 3, 4, 5].map((i) => comment(i, i));
    expect(repliersOf(comments as PostCard["comments"], 2).map((u) => u.id)).toEqual([5, 4]);
  });
});
