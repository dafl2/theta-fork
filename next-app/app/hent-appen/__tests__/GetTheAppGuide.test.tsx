import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { GetTheAppGuide } from "../GetTheAppGuide";
import { APP_STORE_URL, GetTheApp, PLAY_STORE_URL } from "@/components/GetTheApp";
import { APK_URL, GET_THE_APP_PATH } from "@/lib/getTheApp";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

function as(ua: string) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
}

/** The ways shown open, as their headings, and the folded ones, as their summaries. */
function layout() {
  const open = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  const folded = Array.from(document.querySelectorAll("summary")).map((s) => s.textContent);
  return { open, folded };
}

/** OSO-1176: every way to get Theta, this device's first. */
describe("/hent-appen", () => {
  afterEach(() => vi.restoreAllMocks());

  it("puts Google Play and the APK first on Android", () => {
    as(ANDROID);
    render(<GetTheAppGuide serverDevice="desktop" />);
    expect(layout()).toEqual({
      open: ["Fra Google Play", "Uden Google Play", "Hent Theta-appen"],
      folded: ["Som web-app", "Fra App Store"],
    });
  });

  it("puts the App Store and the web app first on an iPhone", () => {
    as(IPHONE);
    render(<GetTheAppGuide serverDevice="desktop" />);
    expect(layout()).toEqual({
      open: ["Fra App Store", "Som web-app", "Hent Theta-appen"],
      folded: ["Fra Google Play", "Uden Google Play"],
    });
  });

  it("puts the web app first on a computer", () => {
    as(DESKTOP);
    render(<GetTheAppGuide serverDevice="desktop" />);
    expect(layout().open).toEqual(["Som web-app", "Hent Theta-appen"]);
    const steps = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(steps).toEqual(["Computer", "iPhone og iPad", "Android"]);
  });

  it("renders the server's guess first, so a phone's first paint is in its order", () => {
    const html = renderToString(<GetTheAppGuide serverDevice="android" />);
    expect(html.indexOf("Fra Google Play</h2>")).toBeGreaterThan(-1);
    expect(html.match(/<details/g)).toHaveLength(2);
  });

  it("links each way to where it installs from", () => {
    as(ANDROID);
    render(<GetTheAppGuide serverDevice="desktop" />);
    expect(screen.getByRole("link", { name: "Google Play" })).toHaveAttribute("href", PLAY_STORE_URL);
    expect(screen.getByRole("link", { name: "App Store" })).toHaveAttribute("href", APP_STORE_URL);
    expect(screen.getByRole("link", { name: "Hent APK" })).toHaveAttribute("href", APK_URL);
  });

  it("walks through the APK install, and says what it cannot do", () => {
    as(ANDROID);
    render(<GetTheAppGuide serverDevice="desktop" />);
    const apk = screen.getByRole("heading", { name: "Uden Google Play" }).closest("section")!;
    const steps = within(apk).getAllByRole("listitem");
    expect(steps).toHaveLength(4);
    expect(within(steps[0]).getByText("Hent APK").tagName).toBe("STRONG");
    expect(within(apk).getByText(/afinstallere den først/)).toBeInTheDocument();
    expect(within(apk).getByText(/kan appen ikke sende notifikationer/)).toBeInTheDocument();
  });

  it("is linked from the Hent appen block", () => {
    render(<GetTheApp />);
    expect(screen.getByRole("link", { name: "Andre måder at hente Theta" })).toHaveAttribute(
      "href",
      GET_THE_APP_PATH,
    );
  });
});
