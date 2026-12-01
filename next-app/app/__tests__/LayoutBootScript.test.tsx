import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

// `next/font/local` is a build-time transform with no runtime in vitest, and
// the font is not what is under test.
vi.mock("next/font/local", () => ({
  default: () => ({ variable: "--font-inter" }),
}));

import RootLayout from "../layout";

// The layout reads the request's cookies to resolve the locale; there is no
// request here.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
import {
  BOLD_TEXT_CLASS,
  BOLD_TEXT_KEY,
  HIGH_CONTRAST_CLASS,
  HIGH_CONTRAST_KEY,
  TEXT_SIZE_KEY,
  THEME_DARK_CLASS,
  THEME_STORAGE_KEY,
} from "@/lib/appearance";

/**
 * THE INLINE BOOT SCRIPT — OSO-304, then OSO-636
 *
 * It is a string in `dangerouslySetInnerHTML`, so it is invisible to the
 * typechecker, to lint and to every other test in this suite: the theme is
 * applied by JavaScript that nothing else verifies. The key and class name
 * are interpolated from `lib/appearance.ts`, so a rename cannot split the two
 * sides — but the stored VALUES and the logic around them are still only in
 * the string.
 *
 * IT USED TO APPLY TWO PREFERENCES. The contrast branch went in OSO-636 when
 * its values became the defaults, and with it the three cases that covered it.
 * The two that remain are the ones that were never really about contrast: an
 * absent `matchMedia`, and a `localStorage` that throws from the accessor.
 *
 * So the string is pulled out of the rendered tree and RUN, against a real
 * `localStorage` and a real root element, once per case.
 */

function findBootScript(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  const element = node as {
    props?: Record<string, unknown>;
  };
  const html = (
    element.props?.dangerouslySetInnerHTML as { __html?: string } | undefined
  )?.__html;
  if (typeof html === "string") return html;

  const children = element.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findBootScript(child);
    if (found) return found;
  }
  return null;
}

/** Rendered once: the layout is async (it resolves the locale). */
let layout: unknown;
beforeAll(async () => {
  layout = await RootLayout({ children: null });
});

function bootScript(): string {
  const source = findBootScript(layout);
  if (!source) throw new Error("the boot script is not in the rendered layout");
  return source;
}

/** The IIFE — the theme. jsdom has no `navigator.serviceWorker`. */
function run(): void {
  const source = bootScript();
  const iife = source.slice(0, source.indexOf("})();") + "})();".length);
  new Function(iife)();
}

/** Everything after the IIFE: the service-worker registration. */
function runRegistration(source = bootScript()): void {
  new Function(source.slice(source.indexOf("})();") + "})();".length))();
}

/** The boot script of a layout rendered under these env values; only they are put back after. */
async function bootScriptWith(env: Record<string, string>): Promise<string> {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const source = findBootScript(await RootLayout({ children: null }));
    if (!source) throw new Error("the boot script is not in the rendered layout");
    return source;
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/**
 * jsdom has no `matchMedia` and the script asks it whether the SYSTEM prefers
 * dark — so without this stub the call throws, the script's own `try` swallows
 * it, and every assertion about the lines AFTER it fails for a reason that has
 * nothing to do with them. A real browser has had `matchMedia` for a decade.
 */
beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  document.documentElement.style.fontSize = "";
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
});

describe("the inline boot script", () => {
  it("does nothing with no preference stored", () => {
    run();
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(false);
  });

  it("applies the stored dark theme before React runs", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    run();
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(true);
  });

  /**
   * An old embedded WebView without `matchMedia` loses the SYSTEM theme guess
   * and nothing else — the script's own `try` swallows it rather than taking
   * the page's first paint down with it.
   */
  it("survives a missing matchMedia, and keeps an explicit choice", () => {
    vi.stubGlobal("matchMedia", undefined);
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    expect(() => run()).not.toThrow();
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(true);

    document.documentElement.className = "";
    localStorage.setItem(THEME_STORAGE_KEY, "system");
    expect(() => run()).not.toThrow();
    expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(false);
  });

  /**
   * The reason the `try` is there. A browser set to block site data throws
   * from the `localStorage` ACCESSOR, and before OSO-304 that took the whole
   * script down — losing the theme in the browsers most likely to be locked
   * down.
   */
  it("survives a localStorage that throws, and leaves the defaults standing", () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    try {
      expect(() => run()).not.toThrow();
      expect(document.documentElement.classList.contains(THEME_DARK_CLASS)).toBe(false);
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
    }
  });
});

/**
 * THE REST OF UDSEENDE (OSO-1243/1244/1245): the text size is the root's font
 * size, bold text and high contrast are classes, and high contrast also comes
 * on when the browser asks for more contrast, whatever is stored.
 */
describe("the boot script's text size, bold text and high contrast", () => {
  const root = () => document.documentElement;

  it("leaves the root alone with nothing stored", () => {
    run();
    expect(root().style.fontSize).toBe("");
    expect(root().classList.contains(BOLD_TEXT_CLASS)).toBe(false);
    expect(root().classList.contains(HIGH_CONTRAST_CLASS)).toBe(false);
  });

  it("applies the stored size, bold text and high contrast", () => {
    localStorage.setItem(TEXT_SIZE_KEY, "large");
    localStorage.setItem(BOLD_TEXT_KEY, "1");
    localStorage.setItem(HIGH_CONTRAST_KEY, "1");
    run();
    expect(root().style.fontSize).toBe("115%");
    expect(root().classList.contains(BOLD_TEXT_CLASS)).toBe(true);
    expect(root().classList.contains(HIGH_CONTRAST_CLASS)).toBe(true);
  });

  it("ignores a size it does not know, and switches stored off", () => {
    localStorage.setItem(TEXT_SIZE_KEY, "huge");
    localStorage.setItem(BOLD_TEXT_KEY, "0");
    localStorage.setItem(HIGH_CONTRAST_KEY, "0");
    run();
    expect(root().style.fontSize).toBe("");
    expect(root().className).toBe("");
  });

  it("turns high contrast on when the browser asks for more, storage blocked or not", () => {
    vi.stubGlobal("matchMedia", vi.fn((q: string) => ({ matches: q.includes("prefers-contrast") })));
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    try {
      run();
      expect(root().classList.contains(HIGH_CONTRAST_CLASS)).toBe(true);
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
    }
  });

  it("keeps the stored size and bold text without matchMedia", () => {
    vi.stubGlobal("matchMedia", undefined);
    localStorage.setItem(TEXT_SIZE_KEY, "small");
    localStorage.setItem(BOLD_TEXT_KEY, "1");
    run();
    expect(root().style.fontSize).toBe("90%");
    expect(root().classList.contains(BOLD_TEXT_CLASS)).toBe(true);
  });
});

/**
 * THE SERVICE-WORKER REGISTRATION — THETA-APP-A/B
 *
 * `register()` returns a promise that rejects in several ordinary situations
 * (private browsing, a WebView with storage locked down), and with nothing
 * attached to it that rejection reaches `window.onunhandledrejection` and is
 * reported as an application error. Two of those landed in Sentry as
 * `Error: Rejected` on `/login` and on an invitation link — attributed to our
 * own page, with the WebView's shim for `register` as the only frame, which
 * reads exactly like the injected noise `lib/sentry-noise.ts` filters and is
 * not: the call is ours.
 *
 * This part of the string had no test at all, which is how it shipped
 * unguarded — the old helper deliberately sliced it off.
 */
describe("the boot script's service-worker registration", () => {
  it("handles a rejected registration instead of leaving it unhandled", async () => {
    const warn = vi.fn();
    const register = vi.fn(() => Promise.reject(new Error("Rejected")));
    vi.stubGlobal("console", { ...console, warn });
    vi.stubGlobal("navigator", { serviceWorker: { register } });

    runRegistration();
    // Let the rejection settle. Without a `.catch` this is the tick on which
    // the browser would raise `unhandledrejection`.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(register).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("survives a browser that throws from register() rather than rejecting", () => {
    const warn = vi.fn();
    vi.stubGlobal("console", { ...console, warn });
    vi.stubGlobal("navigator", {
      serviceWorker: {
        register: () => {
          throw new TypeError("no");
        },
      },
    });

    expect(() => runRegistration()).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("registers the worker as dev under next dev, so it caches nothing — a build id or not", async () => {
    const register = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    runRegistration(await bootScriptWith({ NODE_ENV: "development", NEXT_PUBLIC_BUILD_ID: "abc1234" }));
    expect(register).toHaveBeenCalledWith("/sw.js?dev=1");
  });

  it("registers it under the build's id where there is one", async () => {
    const register = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    runRegistration(await bootScriptWith({ NODE_ENV: "production", NEXT_PUBLIC_BUILD_ID: "abc1234" }));
    expect(register).toHaveBeenCalledWith("/sw.js?v=abc1234");
  });

  it("still caches a build that lacks an id — under \"build\" — rather than turning it into dev", async () => {
    const register = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    runRegistration(await bootScriptWith({ NODE_ENV: "production", NEXT_PUBLIC_BUILD_ID: "" }));
    expect(register).toHaveBeenCalledWith("/sw.js?v=build");
  });

  it("does nothing at all where the browser has no service worker", () => {
    vi.stubGlobal("navigator", {});
    expect(() => runRegistration()).not.toThrow();
  });
});
