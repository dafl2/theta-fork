// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PinPage } from "../PinPage";

vi.mock("next/dynamic", () => ({
  __esModule: true,
  default: () =>
    function MapStub({ point, onPick }: { point: { lat: number; lng: number } | null; onPick: (p: { lat: number; lng: number }) => void }) {
      return (
        <div>
          <span data-testid="pin">{point ? `${point.lat},${point.lng}` : ""}</span>
          <button type="button" onClick={() => onPick({ lat: 1, lng: 2 })}>
            stub-click
          </button>
        </div>
      );
    },
}));

function inApp(caps: string) {
  const postMessage = vi.fn();
  (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage };
  document.documentElement.dataset.nativeCaps = caps;
  return postMessage;
}

function renderPage(start: { lat: number; lng: number } | null, group?: { token: string | null }) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {group ? <PinPage group start={start} token={group.token} /> : <PinPage start={start} />}
    </QueryClientProvider>,
  );
}

afterEach(() => {
  document.documentElement.removeAttribute("data-native-caps");
  delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
});

describe("/kort/naal", () => {
  it("pre-places the pin from the URL value", () => {
    renderPage({ lat: 55.5, lng: 12.5 });
    expect(screen.getByTestId("pin").textContent).toBe("55.5,12.5");
  });

  it("Brug posts the chosen point, then close", () => {
    const post = inApp("close pin-picker");
    renderPage(null);
    fireEvent.click(screen.getByText("stub-click"));
    fireEvent.click(screen.getByRole("button", { name: "Brug" }));
    expect(post.mock.calls.map((c) => JSON.parse(c[0]))).toEqual([
      { type: "pin", point: { lat: 1, lng: 2 }, address: null },
      { type: "pin", point: { lat: 1, lng: 2 }, address: null },
      { type: "close" },
    ]);
  });

  it("hands an event's pin to the app as it is placed, so Back keeps it (OSO-1494)", () => {
    const post = inApp("close pin-picker");
    renderPage(null);
    fireEvent.click(screen.getByText("stub-click"));
    expect(post.mock.calls.map((c) => JSON.parse(c[0]))).toEqual([{ type: "pin", point: { lat: 1, lng: 2 }, address: null }]);
  });

  it("Brug after removing the pin returns null", () => {
    const post = inApp("close pin-picker");
    renderPage({ lat: 55.5, lng: 12.5 });
    fireEvent.click(screen.getByRole("button", { name: "Fjern nålen" }));
    // Removed is handed on at once too.
    expect(JSON.parse(post.mock.calls[0][0])).toEqual({ type: "pin", point: null, address: null });
    fireEvent.click(screen.getByRole("button", { name: "Brug" }));
    expect(JSON.parse(post.mock.calls[1][0])).toEqual({ type: "pin", point: null, address: null });
  });

  it("never renders the only-in-the-app line inside the app", () => {
    inApp("close pin-picker");
    renderPage(null);
    expect(screen.queryByText("Nålen kan kun vælges herfra i Theta-appen.")).toBeNull();
  });

  it("says it outside the app", () => {
    renderPage(null);
    expect(screen.getByText("Nålen kan kun vælges herfra i Theta-appen.")).toBeTruthy();
  });

  it("has no Brug button outside an app that knows the message", () => {
    inApp("close");
    renderPage(null);
    expect(screen.queryByRole("button", { name: "Brug" })).toBeNull();
  });

  describe("?mode=group (OSO-1329)", () => {
    it("is the Placering field, starting from the group's area", () => {
      renderPage(null, { token: "kommune:0751" });
      expect(screen.getByRole("combobox", { name: "Placering" })).toBeTruthy();
      expect(screen.getAllByRole("status")[0].textContent).toBe("Aarhus Kommune");
    });

    it("Brug returns a pin with the area it had", () => {
      const post = inApp("close pin-picker");
      renderPage(null, { token: "kommune:0751" });
      fireEvent.click(screen.getByText("stub-click"));
      fireEvent.click(screen.getByRole("button", { name: "Brug" }));
      expect(JSON.parse(post.mock.calls[0][0])).toEqual({ type: "pin", point: { lat: 1, lng: 2 }, address: null, token: "kommune:0751" });
    });

    it("Brug after Fjern on an area returns none", () => {
      const post = inApp("close pin-picker");
      renderPage(null, { token: "kommune:0751" });
      fireEvent.click(screen.getByRole("button", { name: "Fjern" }));
      fireEvent.click(screen.getByRole("button", { name: "Brug" }));
      expect(JSON.parse(post.mock.calls[0][0])).toEqual({ type: "pin", point: null, address: null, token: null });
    });
  });
});
