import { describe, it, expect, vi } from "vitest";

/**
 * A SKJULT GROUP IS NOINDEX ON EVERY PAGE UNDER IT — OSO-932. Its page opens
 * for anybody with the link, and a link pasted somewhere public is what a
 * crawler follows; "vises ikke i søgning" has to hold for search engines too.
 * Set in the layout, so the pages below inherit it.
 */

const loadGroup = vi.fn();
vi.mock("@/lib/api/server-reads", () => ({ loadGroup: (slug: string) => loadGroup(slug) }));
vi.mock("../GroupLayoutClient", () => ({ default: () => null }));

import { generateMetadata } from "../layout";

const meta = (privacyLevel: string | null) => {
  loadGroup.mockResolvedValue(privacyLevel ? { privacyLevel } : null);
  return generateMetadata({ params: Promise.resolve({ slug: "123" }) });
};

describe("group layout metadata", () => {
  it("keeps a Skjult group out of search indexes", async () => {
    expect((await meta("secret_group")).robots).toEqual({ index: false });
  });

  it("says nothing about indexing for any other group, or none", async () => {
    for (const level of ["public_group", "private_group", null]) {
      expect((await meta(level)).robots).toBeUndefined();
    }
  });
});
