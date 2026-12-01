import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";

import { FavouriteStar } from "../FavouriteStar";

/**
 * THE ONE OWNER OF `PATCH …/membership {isFavourite}`.
 *
 * Three surfaces draw this — the feed sidebar, the group sidebar and
 * `/grupper/mine` — and the mutation's own state is per mounted instance,
 * which is what makes the second test here necessary.
 */

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function refuse() {
  server.use(
    http.patch("*/api/v1/groups/:ref/membership", () => HttpResponse.text("boom", { status: 500 })),
  );
}

/**
 * ONE client across every re-render: the mutation's state lives against it, and
 * swapping it would reset what these tests are about.
 */
function draw(isFavourite: boolean) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (fav: boolean): ReactNode => (
    <QueryClientProvider client={queryClient}>
      <FavouriteStar slug="alfa" isFavourite={fav} />
    </QueryClientProvider>
  );
  const view = render(ui(isFavourite));
  /** The same row, handed a new `isFavourite` — a refetch, from this row's view. */
  return { handed: (fav: boolean) => view.rerender(ui(fav)) };
}

function star() {
  return screen.getByRole("button");
}

const FAILURE = "Favoritten blev ikke gemt. Prøv igen.";

describe("the favourite star", () => {
  it("reports a refusal on the button itself, where a pointer and a screen reader both reach it", async () => {
    refuse();
    draw(false);

    fireEvent.click(star());

    expect(await screen.findByRole("alert")).toHaveTextContent(FAILURE);
    expect(star()).toHaveAttribute("title", FAILURE);
  });

  /**
   * `isError` OUTLIVES THE REASON FOR IT.
   *
   * react-query keeps it on the mutation until the next `mutate` on the same
   * instance, and the instance lives as long as its row is on screen. So a
   * click made offline in the sidebar left that star red and asserting a
   * failure — and went on asserting it after the same group was starred from
   * `/grupper/mine` and refetched as a favourite. The component was reporting
   * a failure about a state that had since become true.
   */
  it("stops reporting the failure once the state it asked for arrives from anywhere", async () => {
    refuse();
    const { handed } = draw(false);

    fireEvent.click(star());
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILURE);

    // The same group, starred successfully somewhere else and refetched: this
    // row is simply handed `isFavourite` — nothing tells it the click was
    // retried, because nothing here retried it.
    handed(true);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(star()).toHaveAttribute("title", "Fjern fra favoritter");
  });

  it("keeps reporting it while the state it asked for is still not the state it is given", async () => {
    refuse();
    const { handed } = draw(false);

    fireEvent.click(star());
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILURE);

    // A re-render that changes nothing about the answer must not clear it —
    // otherwise the reset is a coincidence of rendering rather than a fact
    // about the state.
    handed(false);

    expect(screen.getByRole("alert")).toHaveTextContent(FAILURE);
  });
});
