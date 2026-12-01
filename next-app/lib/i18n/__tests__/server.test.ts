import { afterEach, describe, expect, it, vi } from "vitest";

const request = { cookies: {} as Record<string, string>, headers: new Headers() };
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name in request.cookies ? { value: request.cookies[name] } : undefined),
    has: (name: string) => name in request.cookies,
  }),
  headers: async () => request.headers,
}));

const { getLocaleState, isNativeAppRequest, languageToOffer } = await import("../server");

afterEach(() => {
  vi.unstubAllEnvs();
  request.cookies = {};
  request.headers = new Headers();
});

const APP_UA = "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 ThetaApp/1";

describe("getLocaleState", () => {
  it("is Danish and disabled without THETA_I18N, whatever the request says", async () => {
    request.cookies = { theta_locale: "en" };
    request.headers = new Headers({ "accept-language": "en-GB" });
    expect(await getLocaleState()).toEqual({ locale: "da", enabled: false });
  });

  it("takes the cookie", async () => {
    vi.stubEnv("THETA_I18N", "1");
    request.cookies = { theta_locale: "en" };
    request.headers = new Headers({ "accept-language": "da" });
    expect(await getLocaleState()).toEqual({ locale: "en", enabled: true });
  });

  it("starts in Danish without a cookie, whatever Accept-Language says (OSO-1605)", async () => {
    vi.stubEnv("THETA_I18N", "1");
    request.headers = new Headers({ "accept-language": "en-GB,en;q=0.9" });
    expect(await getLocaleState()).toEqual({ locale: "da", enabled: true });
    request.cookies = { theta_locale: "fr" };
    expect(await getLocaleState()).toEqual({ locale: "da", enabled: true });
  });
});

describe("languageToOffer", () => {
  it("offers English to a signed-out browser whose first language is not Danish, and Kalaallisut to a Greenlandic one", async () => {
    vi.stubEnv("THETA_I18N", "1");
    request.headers = new Headers({ "accept-language": "de-DE,da;q=0.8" });
    expect(await languageToOffer()).toBe("en");
    request.headers = new Headers({ "accept-language": "kl-GL,da;q=0.8" });
    expect(await languageToOffer()).toBe("kl");
  });

  it("still asks over a cookie that names no language Theta has", async () => {
    vi.stubEnv("THETA_I18N", "1");
    request.cookies = { theta_locale: "fr" };
    request.headers = new Headers({ "accept-language": "en-GB" });
    expect(await languageToOffer()).toBe("en");
  });

  it("asks nothing of a Danish browser, or one with no header", async () => {
    vi.stubEnv("THETA_I18N", "1");
    request.headers = new Headers({ "accept-language": "da-DK,en;q=0.8" });
    expect(await languageToOffer()).toBeNull();
    request.headers = new Headers();
    expect(await languageToOffer()).toBeNull();
  });

  it("asks nothing once a language is chosen, or of somebody signed in", async () => {
    vi.stubEnv("THETA_I18N", "1");
    request.headers = new Headers({ "accept-language": "en-GB" });
    request.cookies = { theta_locale: "da" };
    expect(await languageToOffer()).toBeNull();
    request.cookies = { _t: "session" };
    expect(await languageToOffer()).toBeNull();
  });

  it("asks nothing inside the native app, which asks for itself, or with THETA_I18N off", async () => {
    request.headers = new Headers({ "accept-language": "en-GB" });
    expect(await languageToOffer()).toBeNull();
    vi.stubEnv("THETA_I18N", "1");
    request.headers = new Headers({ "accept-language": "en-GB", "user-agent": APP_UA });
    expect(await languageToOffer()).toBeNull();
  });
});

describe("isNativeAppRequest", () => {
  it("knows the app's WebView by the user agent it adds, and nothing else by it", async () => {
    request.headers = new Headers({ "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/129 Mobile ThetaApp/1" });
    expect(await isNativeAppRequest()).toBe(true);
    request.headers = new Headers({ "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/129 Mobile" });
    expect(await isNativeAppRequest()).toBe(false);
    request.headers = new Headers();
    expect(await isNativeAppRequest()).toBe(false);
  });
});
