// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import Page from "../page";

vi.mock("@/components/EventMap", () => ({
  EventMap: ({ point }: { point: { lat: number; lng: number } }) => <div data-testid="map">{point.lat},{point.lng}</div>,
}));

const run = async (sp: { lat?: string; lng?: string }) => render(await Page({ searchParams: Promise.resolve(sp) }));

describe("/kort/punkt", () => {
  it("renders the map for a point", async () => {
    const { getByTestId } = await run({ lat: "55.68", lng: "12.57" });
    expect(getByTestId("map").textContent).toBe("55.68,12.57");
  });
  it.each([{}, { lat: "x", lng: "1" }, { lat: "1" }, { lat: "95", lng: "1" }, { lat: "1", lng: "200" }])("renders nothing for %j", async (sp) => {
    const { container } = await run(sp);
    expect(container.innerHTML).toBe("");
  });
});
