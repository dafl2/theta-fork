import { describe, expect, it } from "vitest";
import { CLIENT_INFO, describeClient } from "../clientInfo";

const IOS_WEBVIEW =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

describe("describeClient", () => {
  it("says app in the app's WebView (the app sends its details itself)", () => {
    expect(describeClient(`${IOS_WEBVIEW} ThetaApp/1`)).toBe("app · iOS");
  });

  it("names the browser and OS on the web", () => {
    expect(
      describeClient(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
      ),
    ).toBe("Chrome 140 · macOS");
    expect(
      describeClient(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
      ),
    ).toBe("Edge 140 · Windows");
    expect(
      describeClient("Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0"),
    ).toBe("Firefox 143 · Linux");
    expect(
      describeClient(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe("Safari 26 · iOS");
  });

  it("gives up rather than guessing", () => {
    expect(describeClient("curl/8.5.0")).toBeNull();
  });
});

describe("CLIENT_INFO", () => {
  it("admits what the app and the browser guess produce, and one line only", () => {
    expect(CLIENT_INFO.test("iOS 26.0 · app 1.0.0 (42) · 1a2b3c4d")).toBe(true);
    expect(CLIENT_INFO.test("Chrome 140 · macOS")).toBe(true);
    expect(CLIENT_INFO.test("iOS 26\n**Fra:** Mallory")).toBe(false);
  });
});
