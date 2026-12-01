import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InstallPrompt } from "../InstallPrompt";
import { Dialog } from "../ui/Dialog";
import { APP_STORE_URL, PLAY_STORE_URL } from "../GetTheApp";
import { GET_THE_APP_PATH } from "@/lib/getTheApp";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1";
const IPAD =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

function as(ua: string, maxTouchPoints = 0) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
  Object.defineProperty(navigator, "maxTouchPoints", { value: maxTouchPoints, configurable: true });
}

/** Renders, then navigates once: the prompt waits for a second page. */
function renderAndNavigate() {
  const view = render(<InstallPrompt />);
  pathname = "/g/1";
  view.rerender(<InstallPrompt />);
}

/** OSO-1060: phones are sent to their app store, desktops keep the PWA. */
describe("InstallPrompt", () => {
  beforeEach(() => {
    pathname = "/";
    localStorage.clear();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never;
  });
  afterEach(() => vi.restoreAllMocks());

  it("links an iPhone to the App Store, in any browser", () => {
    as(IPHONE);
    renderAndNavigate();
    expect(screen.getByText("Hent appen")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "App Store" })).toHaveAttribute("href", APP_STORE_URL);
  });

  // OSO-1628: same `z-50` as a dialog and later in the page, it covered the
  // dialog's footer on an iPad.
  it("sits under an open dialog", () => {
    as(IPAD, 5);
    renderAndNavigate();
    render(<Dialog open label="Fil">indhold</Dialog>);
    const z = (el: Element | null) => Number(/(?:^|\s)z-\[?(\d+)\]?(?:\s|$)/.exec(el?.className ?? "")?.[1]);
    const banner = screen.getByText("Hent appen").closest(".fixed");
    expect(z(banner)).toBeLessThan(z(screen.getByRole("dialog").parentElement));
  });

  it("treats a Mac with a touch screen as an iPad", () => {
    as(IPAD, 5);
    renderAndNavigate();
    expect(screen.getByRole("link", { name: "App Store" })).toHaveAttribute("href", APP_STORE_URL);
  });

  it("links Android to Google Play without waiting for beforeinstallprompt", () => {
    as(ANDROID);
    renderAndNavigate();
    const link = screen.getByRole("link", { name: "Google Play" });
    expect(link).toHaveAttribute("href", PLAY_STORE_URL);
    fireEvent.click(link);
    expect(screen.queryByText("Hent appen")).toBeNull();
  });

  it("offers a phone the other ways in, for one without the store (OSO-1176)", () => {
    as(ANDROID);
    renderAndNavigate();
    const link = screen.getByRole("link", { name: "Andre måder at hente Theta" });
    expect(link).toHaveAttribute("href", GET_THE_APP_PATH);
    fireEvent.click(link);
    expect(screen.queryByText("Hent appen")).toBeNull();
  });

  it("stays off /hent-appen, which is the offer in full", () => {
    as(ANDROID);
    const view = render(<InstallPrompt />);
    pathname = GET_THE_APP_PATH;
    view.rerender(<InstallPrompt />);
    expect(screen.queryByText("Hent appen")).toBeNull();
  });

  it("shows once per browser, ever, even when ignored", () => {
    as(IPHONE);
    renderAndNavigate();
    expect(screen.getByText("Hent appen")).toBeInTheDocument();
    cleanup();

    pathname = "/";
    renderAndNavigate();
    expect(screen.queryByText("Hent appen")).toBeNull();
  });

  it("counts an old 30-day expiry as seen", () => {
    as(IPHONE);
    localStorage.setItem("pwa-install-dismissed", "1");
    renderAndNavigate();
    expect(screen.queryByText("Hent appen")).toBeNull();
  });

  it("keeps the PWA install offer on a desktop", () => {
    as(DESKTOP);
    renderAndNavigate();
    expect(screen.queryByText("Installer Theta")).toBeNull();

    const prompt = Object.assign(new Event("beforeinstallprompt"), {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: new Promise(() => {}),
    });
    act(() => {
      window.dispatchEvent(prompt);
    });
    expect(screen.getByText("Installer Theta")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Installer" }));
    expect(prompt.prompt).toHaveBeenCalled();
  });
});
