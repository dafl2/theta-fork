// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { hasNativeCap, postNative, reportPin, reportPosted } from "../nativeBridge";

/**
 * THE WEB SPEAKS ONLY WHEN THE APP SAID IT LISTENS. An app build older than a
 * message reads it as a route change and throws, and the web reaches prod
 * before every phone updates — so a token missing from `data-native-caps`
 * must mean silence, and so must a browser (no bridge at all).
 */
function inApp(caps: string | null) {
  const postMessage = vi.fn();
  (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage };
  if (caps !== null) document.documentElement.dataset.nativeCaps = caps;
  return postMessage;
}

afterEach(() => {
  document.documentElement.removeAttribute("data-native-caps");
  delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
});

describe("hasNativeCap", () => {
  it("matches whole tokens of the space-separated list", () => {
    inApp("event-discussion  composer");
    expect(hasNativeCap("composer")).toBe(true);
    expect(hasNativeCap("event-discussion")).toBe(true);
    expect(hasNativeCap("event")).toBe(false);
    expect(hasNativeCap("compose")).toBe(false);
  });

  it("is false in an app that announces nothing, and in a browser", () => {
    inApp(null);
    expect(hasNativeCap("composer")).toBe(false);

    delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
    // The attribute alone is not the app: nothing could receive the message.
    document.documentElement.dataset.nativeCaps = "composer";
    expect(hasNativeCap("composer")).toBe(false);
  });
});

describe("postNative", () => {
  it("posts JSON when the capability is announced, and says so", () => {
    const postMessage = inApp("composer");
    expect(reportPosted(42, "haven")).toBe(true);
    expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
      type: "posted",
      postId: 42,
      slug: "haven",
    });
  });

  it("stays silent without it — the caller then does the web thing", () => {
    const postMessage = inApp("event-discussion");
    expect(postNative("composer", { type: "composer", dirty: true })).toBe(false);
    expect(reportPosted(42, "haven")).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe("reportPin", () => {
  it("posts the pin only to a shell that announced pin-picker", () => {
    const old = inApp("close");
    expect(reportPin({ lat: 1, lng: 2 }, "x")).toBe(false);
    expect(old).not.toHaveBeenCalled();
    const postMessage = inApp("pin-picker");
    expect(reportPin(null, null)).toBe(true);
    expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({ type: "pin", point: null, address: null });
  });

  it("carries a group's area token, null included, only when given", () => {
    const postMessage = inApp("pin-picker");
    reportPin(null, null, "kommune:0751");
    reportPin(null, null, null);
    expect(postMessage.mock.calls.map((c) => JSON.parse(c[0]))).toEqual([
      { type: "pin", point: null, address: null, token: "kommune:0751" },
      { type: "pin", point: null, address: null, token: null },
    ]);
  });
});
