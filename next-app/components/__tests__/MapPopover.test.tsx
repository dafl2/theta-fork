import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type L from "leaflet";

vi.mock("@/lib/hooks/useGroups", () => ({ useV1Groups: vi.fn(), flatGroups: () => [] }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({}) }));

import { MapPopover } from "../GroupMapPreview";

beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // jsdom lays nothing out: a card's size, as a browser would measure it.
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => 240 });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 150 });
});

/** Reduced motion unless a test says otherwise: closing is then at once, no fade. */
let reduceMotion = true;
beforeEach(() => {
  reduceMotion = true;
  vi.stubGlobal("matchMedia", () => ({ matches: reduceMotion }));
});

function fakeMap() {
  const handlers: Record<string, (() => void)[]> = {};
  return {
    map: {
      getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
      latLngToContainerPoint: () => ({ x: 400, y: 50 }),
      on: (events: string, fn: () => void) => events.split(" ").forEach((e) => (handlers[e] ??= []).push(fn)),
      off: () => {},
    } as unknown as L.Map,
    fire: (event: string) => handlers[event]?.forEach((fn) => fn()),
  };
}

function renderPopover() {
  const onClose = vi.fn();
  const { map, fire } = fakeMap();
  render(
    <div>
      <button type="button">elsewhere</button>
      <MapPopover map={map} latlng={{} as L.LatLng} label="Bøssehuset" onClose={onClose}>
        <button type="button">inside</button>
      </MapPopover>
    </div>,
  );
  return { onClose, fire };
}

describe("MapPopover", () => {
  it("opens where it fits — below a point near the map's top", () => {
    renderPopover();
    const dialog = screen.getByRole("dialog", { name: "Bøssehuset" });
    // 50 + the point's radius and the tip.
    expect(dialog.style.top).toBe("76px");
    // The room a list may take: the map's height less the margin twice.
    expect(dialog.style.getPropertyValue("--popover-room")).toBe("576px");
  });

  it("closes on a click anywhere — in it too — and on Escape", () => {
    const { onClose } = renderPopover();
    fireEvent.click(screen.getByText("inside"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("elsewhere"));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("stays open for a control that works inside it — the list's \"Prøv igen\"", () => {
    const onClose = vi.fn();
    const { map } = fakeMap();
    render(
      <MapPopover map={map} latlng={{} as L.LatLng} label="Bøssehuset" onClose={onClose}>
        <button type="button" data-keeps-popover>
          retry
        </button>
      </MapPopover>,
    );
    fireEvent.click(screen.getByText("retry"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes as soon as the map is grabbed and dragged", () => {
    const { onClose, fire } = renderPopover();
    fire("dragstart");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fades out before it goes, and fades in as it comes", () => {
    reduceMotion = false;
    vi.useFakeTimers();
    try {
      const { onClose } = renderPopover();
      const dialog = screen.getByRole("dialog", { name: "Bøssehuset" });
      expect(dialog.className).toContain("animate-fade-in");
      fireEvent.click(screen.getByText("elsewhere"));
      expect(dialog.className).toContain("animate-fade-out");
      expect(onClose).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(200));
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
