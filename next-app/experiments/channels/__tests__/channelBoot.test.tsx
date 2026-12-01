import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { setChannelMode } from "@/experiments/channels/mode";
import { BOOT_NAV_WIDTH_VAR, CHANNEL_BOOT_ATTR, CHANNEL_BOOT_SCRIPT, SIDEBAR_WIDTH_KEY } from "../channelBoot";
import { ChannelShell } from "../ChannelShell";

let pathname = "/feed";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("../ChannelSidebar", () => ({ ChannelSidebar: () => null }));
// The shell is the one reader of the grant (OSO-856): `/me` says channel mode is granted.
vi.mock("@/lib/hooks/useCurrentUser", async (orig) => ({
  ...(await orig<typeof import("@/lib/hooks/useCurrentUser")>()),
  useMe: () => ({ data: { id: 1, experiments: ["channels"], enabledExperiments: ["channels"] } }),
}));
// For the root layout: a build-time font and a request's cookies.
vi.mock("next/font/local", () => ({ default: () => ({ variable: "--font-inter" }) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));

const root = document.documentElement;
const boot = () => new Function(CHANNEL_BOOT_SCRIPT)();

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute(CHANNEL_BOOT_ATTR);
  root.style.removeProperty(BOOT_NAV_WIDTH_VAR);
  pathname = "/feed";
});
afterEach(() => vi.useRealTimers());

describe("the boot script", () => {
  // Cold-imports the whole root layout: 2.5 s here, 4.4-5.1 s on the Jenkins
  // image build, where the default 5 s started failing it (theta-next main #220).
  it("runs in the root layout's, before first paint", async () => {
    const { default: RootLayout } = await import("@/app/layout");
    const tree = JSON.stringify(await RootLayout({ children: null }));
    expect(tree).toContain(JSON.stringify(CHANNEL_BOOT_SCRIPT).slice(1, -1));
  }, 15000);

  it("marks the page when channel mode is stored on", () => {
    setChannelMode(true);
    boot();
    expect(root.hasAttribute(CHANNEL_BOOT_ATTR)).toBe(true);
  });

  it("leaves the page alone when it is off", () => {
    boot();
    expect(root.hasAttribute(CHANNEL_BOOT_ATTR)).toBe(false);
  });

  it("hands the reserved column the sidebar width the reader dragged to", () => {
    setChannelMode(true);
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "360");
    boot();
    expect(root.style.getPropertyValue(BOOT_NAV_WIDTH_VAR)).toBe("360px");
  });

  it("clamps that width as the sidebar does, and leaves the default when there is none", () => {
    setChannelMode(true);
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "9999");
    boot();
    expect(root.style.getPropertyValue(BOOT_NAV_WIDTH_VAR)).toBe("480px");
    root.style.removeProperty(BOOT_NAV_WIDTH_VAR);
    localStorage.setItem(SIDEBAR_WIDTH_KEY, "junk");
    boot();
    expect(root.style.getPropertyValue(BOOT_NAV_WIDTH_VAR)).toBe("");
  });

  it("lets the page show if the app never takes over", () => {
    vi.useFakeTimers();
    setChannelMode(true);
    boot();
    vi.advanceTimersByTime(4000);
    expect(root.hasAttribute(CHANNEL_BOOT_ATTR)).toBe(false);
  });

  it("survives storage that throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(boot).not.toThrow();
    vi.restoreAllMocks();
  });
});

describe("ChannelShell before hydration (the mode reads off)", () => {
  it("keeps the sidebar's room and holds back a page the mode replaces", () => {
    setChannelMode(true);
    const html = renderToString(<ChannelShell>feed</ChannelShell>);
    expect(html).toContain("[[data-channel-boot]_&amp;]:lg:block");
    expect(html).toContain("[[data-channel-boot]_&amp;]:invisible");
    expect(html).toContain(`w-[var(${BOOT_NAV_WIDTH_VAR},16rem)]`);
  });

  it("shows a channel page's own skeleton", () => {
    setChannelMode(true);
    pathname = "/gruppe-kanal/haven";
    const html = renderToString(<ChannelShell>stream</ChannelShell>);
    expect(html).not.toContain("invisible");
  });
});

describe("ChannelShell after hydration", () => {
  it("drops the mark once the mode is read on", () => {
    setChannelMode(true);
    root.setAttribute(CHANNEL_BOOT_ATTR, "");
    render(<ChannelShell>stream</ChannelShell>);
    expect(root.hasAttribute(CHANNEL_BOOT_ATTR)).toBe(false);
  });

  it("drops a mark that was wrong", () => {
    root.setAttribute(CHANNEL_BOOT_ATTR, "");
    render(<ChannelShell>feed</ChannelShell>);
    expect(root.hasAttribute(CHANNEL_BOOT_ATTR)).toBe(false);
  });
});
