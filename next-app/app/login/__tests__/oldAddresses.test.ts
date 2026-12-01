import { describe, expect, it, vi } from "vitest";

/** OSO-1056: the old login addresses still land somewhere. */

const redirect = vi.fn((to: string) => {
  throw new Error(`redirect ${to}`);
});
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));

import LoginCodePage from "../kode/page";
import OlderLoginLinkPage from "../link/[token]/page";

describe("old login addresses", () => {
  it("/login/kode is /login now, with its query", async () => {
    await expect(LoginCodePage({ searchParams: Promise.resolve({ redirect: "/grupper/haven" }) })).rejects.toThrow(
      "redirect /login?redirect=%2Fgrupper%2Fhaven",
    );
    await expect(LoginCodePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("redirect /login");
  });

  it("a link from a mail sent before goes to the retired-link page", async () => {
    await expect(OlderLoginLinkPage({ params: Promise.resolve({ token: "k1.abc" }) })).rejects.toThrow(
      "redirect /adgang/k1.abc",
    );
  });
});
