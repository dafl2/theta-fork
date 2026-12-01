import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetSystemConfirmsCopy, systemConfirmsCopy } from "../clipboard";

/** Android 13+ says "Copied" itself; our own notice only where we cannot know (Thea, 2026-11-24). */
describe("systemConfirmsCopy", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    forgetSystemConfirmsCopy();
  });

  const phone = (userAgent: string, userAgentData?: object) =>
    vi.stubGlobal("navigator", { userAgent, userAgentData });

  it("is true on Android 13 and later, read from the client hints", async () => {
    phone("Mozilla/5.0 (Linux; Android 10; K) Chrome/140 Mobile", {
      platform: "Android",
      getHighEntropyValues: async () => ({ platformVersion: "14.0.0" }),
    });
    expect(await systemConfirmsCopy()).toBe(true);
  });

  it("is false on Android 12", async () => {
    phone("Mozilla/5.0 (Linux; Android 10; K) Chrome/140 Mobile", {
      platform: "Android",
      getHighEntropyValues: async () => ({ platformVersion: "12.0.0" }),
    });
    expect(await systemConfirmsCopy()).toBe(false);
  });

  it("reads a user-agent string that carries the version, but not Chromium's frozen one", async () => {
    phone("Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0");
    expect(await systemConfirmsCopy()).toBe(true);
    forgetSystemConfirmsCopy();
    phone("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140 Mobile");
    expect(await systemConfirmsCopy()).toBe(false);
  });

  it("is false on an iPhone and on a computer", async () => {
    phone("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1");
    expect(await systemConfirmsCopy()).toBe(false);
    forgetSystemConfirmsCopy();
    phone("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140", { platform: "macOS" });
    expect(await systemConfirmsCopy()).toBe(false);
  });
});
