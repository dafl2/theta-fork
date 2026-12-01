import { describe, it, expect, vi, afterEach } from "vitest";
import { copyToClipboard } from "../clipboard";

function stubClipboard(writeText: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
  });
}

afterEach(() => {
  stubClipboard(undefined);
});

describe("copyToClipboard", () => {
  it("writes the text and reports success", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    await expect(copyToClipboard("https://theta.dk/grupper/x")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://theta.dk/grupper/x");
  });

  // A denied permission / blocking extension must not read as success.
  it("reports failure when the write rejects", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("NotAllowedError")));

    await expect(copyToClipboard("x")).resolves.toBe(false);
  });

  // Insecure contexts have no navigator.clipboard at all.
  it("reports failure when the clipboard API is missing", async () => {
    stubClipboard(undefined);

    await expect(copyToClipboard("x")).resolves.toBe(false);
  });
});
