import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { PinPicker } from "../PinPicker";

// Leaflet needs a layout engine; the inner map is stubbed and its props are the assertion.
vi.mock("next/dynamic", () => ({
  __esModule: true,
  default: () =>
    function MapStub({
      point,
      focusKey,
      onPick,
    }: {
      point: { lat: number; lng: number } | null;
      focusKey: number;
      onPick: (p: { lat: number; lng: number }) => void;
    }) {
      return (
        <div>
          <span data-testid="pin">{point ? `${point.lat},${point.lng}` : ""}</span>
          <span data-testid="focus">{focusKey}</span>
          <button type="button" onClick={() => onPick({ lat: 1, lng: 2 })}>
            stub-click
          </button>
        </div>
      );
    },
}));

const searches: string[] = [];
const hits = [
  { label: "Rådhuspladsen 1, 1550 København V", point: { lat: 55.6761, lng: 12.5683 } },
  { label: "Rådhusgade 2, 8000 Aarhus C", point: { lat: 56.15, lng: 10.2 } },
];
const server = setupServer(
  http.get("/api/v1/places/search", ({ request }) => {
    searches.push(new URL(request.url).searchParams.get("q") ?? "");
    return HttpResponse.json({ data: hits, meta: { requestId: "t" } });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  searches.length = 0;
});
afterAll(() => server.close());

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("PinPicker", () => {
  it("searches once after the debounce and picks a hit", async () => {
    const onChange = vi.fn();
    render(<PinPicker value={null} onChange={onChange} />, { wrapper });
    fireEvent.change(screen.getByPlaceholderText("Søg efter en adresse"), { target: { value: "Rådhus" } });
    const first = await screen.findByText(hits[0].label);
    expect(searches).toEqual(["Rådhus"]);
    fireEvent.click(first);
    expect(onChange).toHaveBeenCalledWith(hits[0].point, hits[0].label);
  });

  it("picks with the keyboard", async () => {
    const onChange = vi.fn();
    render(<PinPicker value={null} onChange={onChange} />, { wrapper });
    fireEvent.change(screen.getByPlaceholderText("Søg efter en adresse"), { target: { value: "Rådhus" } });
    await screen.findByText(hits[1].label);
    const input = screen.getByPlaceholderText("Søg efter en adresse");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(hits[1].point, hits[1].label);
  });

  it("a map click keeps the last picked address", async () => {
    const onChange = vi.fn();
    render(<PinPicker value={null} onChange={onChange} />, { wrapper });
    fireEvent.change(screen.getByPlaceholderText("Søg efter en adresse"), { target: { value: "Rådhus" } });
    fireEvent.click(await screen.findByText(hits[0].label));
    fireEvent.click(screen.getByText("stub-click"));
    expect(onChange).toHaveBeenLastCalledWith({ lat: 1, lng: 2 }, hits[0].label);
  });

  it("loads no map until it is active, then keeps it", () => {
    const { rerender } = render(<PinPicker value={null} onChange={vi.fn()} active={false} />, { wrapper });
    expect(screen.queryByText("stub-click")).toBeNull();
    rerender(<PinPicker value={null} onChange={vi.fn()} active />);
    expect(screen.getByText("stub-click")).toBeTruthy();
    rerender(<PinPicker value={null} onChange={vi.fn()} active={false} />);
    expect(screen.getByText("stub-click")).toBeTruthy();
  });

  it("says the pin is set, with the picked address when known", async () => {
    const { rerender } = render(<PinPicker value={{ lat: 1, lng: 2 }} onChange={vi.fn()} />, { wrapper });
    expect(screen.getByRole("status").textContent).toBe("Nålen er sat");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Rådhus" } });
    fireEvent.click(await screen.findByText(hits[0].label));
    rerender(<PinPicker value={hits[0].point} onChange={vi.fn()} />);
    expect(screen.queryByText("Nålen er sat")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(hits[0].label);
  });

  it("shows a saved address until a hit is picked", () => {
    render(<PinPicker value={{ lat: 1, lng: 2 }} address="Thoravej 29" onChange={vi.fn()} />, { wrapper });
    expect(screen.getByRole("status").textContent).toBe("Thoravej 29");
    expect(screen.queryByText("Nålen er sat")).toBeNull();
  });

  it("removes the pin", async () => {
    const onChange = vi.fn();
    render(<PinPicker value={{ lat: 1, lng: 2 }} onChange={onChange} />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Fjern nålen" }));
    expect(onChange).toHaveBeenCalledWith(null, null);
  });

  it("says so on a 503 and the map stays clickable", async () => {
    server.use(
      http.get("/api/v1/places/search", () =>
        HttpResponse.json(
          { error: { code: "placesUnavailable", message: "x" }, meta: { requestId: "t" } },
          { status: 503 },
        ),
      ),
    );
    const onChange = vi.fn();
    render(<PinPicker value={null} onChange={onChange} />, { wrapper });
    fireEvent.change(screen.getByPlaceholderText("Søg efter en adresse"), { target: { value: "Rådhus" } });
    expect(await screen.findByText("Adressesøgningen virker ikke lige nu")).toBeTruthy();
    fireEvent.click(screen.getByText("stub-click"));
    expect(onChange).toHaveBeenCalledWith({ lat: 1, lng: 2 }, null);
  });

  it("is a combobox whose active option follows ArrowDown", async () => {
    render(<PinPicker value={null} onChange={vi.fn()} />, { wrapper });
    const input = screen.getByRole("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    fireEvent.change(input, { target: { value: "Rådhus" } });
    await screen.findByRole("listbox");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    const options = screen.getAllByRole("option");
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);
    expect(options[1].getAttribute("aria-selected")).toBe("true");
  });

  it("moves focus to the field after removing the pin", () => {
    render(<PinPicker value={{ lat: 1, lng: 2 }} onChange={vi.fn()} />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Fjern nålen" }));
    expect(document.activeElement).toBe(screen.getByRole("combobox"));
  });

  it("says so when a search finds nothing", async () => {
    server.use(http.get("/api/v1/places/search", () => HttpResponse.json({ data: [], meta: { requestId: "t" } })));
    render(<PinPicker value={null} onChange={vi.fn()} />, { wrapper });
    fireEvent.change(screen.getByPlaceholderText("Søg efter en adresse"), { target: { value: "xyzzy" } });
    expect(await screen.findByText("Ingen adresser fundet")).toBeTruthy();
  });

  it("does not show old hits again after a pick", async () => {
    render(<PinPicker value={null} onChange={vi.fn()} />, { wrapper });
    const input = screen.getByPlaceholderText("Søg efter en adresse");
    fireEvent.change(input, { target: { value: "Rådhus" } });
    fireEvent.click(await screen.findByText(hits[0].label));
    fireEvent.focus(input);
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
