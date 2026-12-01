import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/** OSO-1205: Theta's own Danish pages for an unknown address and a page that threw. */

vi.mock("@/lib/i18n/server", () => ({ getT: async (m: { da: unknown }) => m.da }));
const captureException = vi.fn();
vi.mock("@sentry/nextjs", () => ({ captureException: (e: unknown) => captureException(e) }));

import NotFound from "../not-found";
import ErrorPage from "../error";

describe("not-found", () => {
  it("says the page does not exist and links home", async () => {
    render(await NotFound());
    expect(screen.getByRole("heading", { name: "Siden findes ikke" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Gå til forsiden" }).getAttribute("href")).toBe("/");
  });
});

describe("error", () => {
  it("reports the error, retries with reset and links home", () => {
    const reset = vi.fn();
    const error = new Error("boom");
    render(<ErrorPage error={error} reset={reset} />);
    expect(screen.getByRole("heading", { name: "Noget gik galt" })).toBeTruthy();
    expect(captureException).toHaveBeenCalledWith(error);
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    expect(reset).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Gå til forsiden" }).getAttribute("href")).toBe("/");
  });
});
