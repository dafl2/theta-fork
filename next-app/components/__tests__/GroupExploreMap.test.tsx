import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { GroupExploreMap } from "../GroupExploreMap";
import type { GroupLocation } from "@/lib/hooks/useGroups";

/**
 * THE MAP READS THE FACET, NOT A LIST OF GROUPS
 *
 * `GET /theta/groups/locations` sent EVERY located group — thirty thousand
 * rows, each with a name, a cover URL and two member counts — so the client
 * could count them per place. `GET /group-locations` is the aggregate: one row
 * per distinct `baseLocation` with a `groupCount`, plus the row whose
 * `location` is `null` for the groups that declared none.
 *
 * These tests pin the three things that could quietly go wrong in that swap:
 * that the `null` row is read as "uden placering" and NOT plotted as a place,
 * that every page of the facet is walked (a map missing two thirds of its
 * markers is a wrong map, not a loading one), and that `?hasLocation=` — a
 * BOOLEAN filter on `/groups`, which is a different thing entirely — is never
 * what gets asked for.
 */

// Leaflet touches `window` at import time and jsdom has no layout engine, so
// the inner map is stubbed and the props it receives are the assertion.
vi.mock("next/dynamic", () => ({
  __esModule: true,
  default: () =>
    function MapStub({
      places,
      pins,
      q,
    }: {
      places: GroupLocation[];
      pins?: { id: number; point: { lat: number; lng: number } }[];
      q?: string;
    }) {
      (globalThis as { __placesSeen?: unknown[] }).__placesSeen?.push(places);
      return (
        <div>
          <span data-testid="places">
            {places.map((p) => `${p.location}:${p.groupCount}`).join("|")}
          </span>
          <span data-testid="pins">{(pins ?? []).map((p) => `${p.id}@${p.point.lat},${p.point.lng}`).join("|")}</span>
          <span data-testid="q">{q ?? ""}</span>
        </div>
      );
    },
}));

const requests: { path: string; query: Record<string, string> }[] = [];

const pointRequests: { path: string; query: Record<string, string> }[] = [];

const server = setupServer(
  http.get("/api/v1/group-locations", ({ request }) => {
    const url = new URL(request.url);
    requests.push({
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
    });
    if (!url.searchParams.get("cursor")) {
      return HttpResponse.json({
        // The route orders the `null` row onto page one deliberately, so this
        // figure is never stuck behind a cursor.
        data: [
          { location: null, groupCount: 812 },
          { location: "kommune:0101", groupCount: 4 },
        ],
        page: { nextCursor: "c2", prevCursor: null, hasMore: true },
        meta: { requestId: "t" },
      });
    }
    return HttpResponse.json({
      data: [{ location: "postnummer:9000", groupCount: 1 }],
      page: { nextCursor: null, prevCursor: null, hasMore: false },
      meta: { requestId: "t" },
    });
  }),
  // Recorded apart from `requests`: those assertions are about the facet route.
  http.get("/api/v1/group-points", ({ request }) => {
    pointRequests.push({ path: new URL(request.url).pathname, query: Object.fromEntries(new URL(request.url).searchParams.entries()) });
    return HttpResponse.json({
      data: [{ id: 5, slug: "5", name: "Pinned", imageUrl: null, imageUrl2x: null, cardImageUrl2x: null, point: { lat: 55.5, lng: 12.5 } }],
      page: { nextCursor: null, prevCursor: null, hasMore: false },
      meta: { requestId: "t" },
    });
  }),
);

beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  requests.length = 0;
  pointRequests.length = 0;
});
afterAll(() => server.close());

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("GroupExploreMap", () => {
  it("asks the facet for area-only groups and hands the map the pinned groups as their own markers", async () => {
    render(<GroupExploreMap parentSlug="groenne" q="strik" />, { wrapper });

    await waitFor(() => expect(screen.getByTestId("pins").textContent).toBe("5@55.5,12.5"));
    const facet = requests.filter((r) => r.path === "/api/v1/group-locations");
    expect(facet.length).toBeGreaterThan(0);
    for (const r of facet) expect(r.query.hasPoint).toBe("false");
    const points = pointRequests[0];
    expect(points.query).toMatchObject({ parent: "groenne", q: "strik" });
  });

  it("gives the map the search its points are for — the last one, until the new one's points arrive", async () => {
    let release: (() => void) | null = null;
    server.use(
      http.get("/api/v1/group-locations", async ({ request }) => {
        const q = new URL(request.url).searchParams.get("q");
        if (q === "ny") await new Promise<void>((ok) => (release = ok));
        return HttpResponse.json({
          data: [{ location: q === "ny" ? "kommune:0147" : "kommune:0101", groupCount: 1 }],
          page: { nextCursor: null, prevCursor: null, hasMore: false },
          meta: { requestId: "t" },
        });
      }),
    );
    const { rerender } = render(<GroupExploreMap q="gammel" />, { wrapper });
    await waitFor(() => expect(screen.getByTestId("places").textContent).toBe("kommune:0101:1"));

    rerender(<GroupExploreMap q="ny" />);
    // The old points, and still the old search with them.
    await waitFor(() => expect(release).not.toBeNull());
    expect(screen.getByTestId("q").textContent).toBe("gammel");
    release!();
    await waitFor(() => expect(screen.getByTestId("places").textContent).toBe("kommune:0147:1"));
    expect(screen.getByTestId("q").textContent).toBe("ny");
  });

  it("plots one marker per PLACE and keeps the null row out of them", async () => {
    render(<GroupExploreMap />, { wrapper });

    await waitFor(() =>
      expect(screen.getByTestId("places").textContent).toBe(
        "kommune:0101:4|postnummer:9000:1",
      ),
    );
  });

  it("walks every page of the facet", async () => {
    render(<GroupExploreMap />, { wrapper });

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[0].path).toBe("/api/v1/group-locations");
    expect(requests[1].query.cursor).toBe("c2");
  });

  it("asks the facet route, never `/groups?hasLocation=`", async () => {
    render(<GroupExploreMap />, { wrapper });

    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    for (const request of requests) {
      expect(request.path).toBe("/api/v1/group-locations");
      expect(request.query.hasLocation).toBeUndefined();
    }
  });

  it("hands the map the same places on a re-render, so a key typed in the page's search redraws nothing", async () => {
    const seen: unknown[] = [];
    (globalThis as { __placesSeen?: unknown[] }).__placesSeen = seen;
    const { rerender } = render(<GroupExploreMap q="" />, { wrapper });
    await waitFor(() => expect(screen.getByTestId("places").textContent).toContain("postnummer:9000"));
    const before = seen.length;
    rerender(<GroupExploreMap q="" />);
    expect(seen.length).toBeGreaterThan(before);
    expect(seen.at(-1)).toBe(seen[before - 1]);
    delete (globalThis as { __placesSeen?: unknown[] }).__placesSeen;
  });

  it("scopes to a parent group when asked", async () => {
    render(<GroupExploreMap parentSlug="groenne" />, { wrapper });

    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(requests[0].query.parent).toBe("groenne");
  });

  it("asks for the page's search, and draws the map for a search that finds nothing", async () => {
    server.use(
      http.get("/api/v1/group-locations", ({ request }) => {
        requests.push({ path: new URL(request.url).pathname, query: Object.fromEntries(new URL(request.url).searchParams.entries()) });
        return HttpResponse.json({
          data: [],
          page: { nextCursor: null, prevCursor: null, hasMore: false },
          meta: { requestId: "t" },
        });
      }),
    );
    render(<GroupExploreMap q="strik" />, { wrapper });

    expect(await screen.findByTestId("places")).toBeDefined();
    expect(requests[0].query.q).toBe("strik");
    expect(screen.queryByText("Ingen grupper har valgt en placering endnu.")).toBeNull();
  });

  it("says so when no place has a group, rather than drawing an empty map", async () => {
    server.use(
      http.get("/api/v1/group-locations", () =>
        HttpResponse.json({
          data: [{ location: null, groupCount: 3 }],
          page: { nextCursor: null, prevCursor: null, hasMore: false },
          meta: { requestId: "t" },
        }),
      ),
      http.get("/api/v1/group-points", () =>
        HttpResponse.json({
          data: [],
          page: { nextCursor: null, prevCursor: null, hasMore: false },
          meta: { requestId: "t" },
        }),
      ),
    );
    const { unmount } = render(<GroupExploreMap />, { wrapper });

    expect(
      await screen.findByText("Ingen grupper har valgt en placering endnu."),
    ).toBeDefined();
    unmount();

    // Under Kun offentlige that would be untrue: it is the public groups that have none (OSO-1430).
    render(<GroupExploreMap publicOnly />, { wrapper });
    expect(await screen.findByText("Ingen offentlige grupper har valgt en placering endnu.")).toBeDefined();
    expect(screen.queryByText("Ingen grupper har valgt en placering endnu.")).toBeNull();
  });

  it("asks the facet and the pins for the public groups only under Kun offentlige (OSO-1430)", async () => {
    render(<GroupExploreMap publicOnly />, { wrapper });
    await waitFor(() => expect(pointRequests.length).toBeGreaterThan(0));
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    for (const r of requests) expect(r.query.public).toBe("true");
    expect(pointRequests[0].query.public).toBe("true");
  });

  it("leaves `public` off the requests when the switch is off", async () => {
    render(<GroupExploreMap />, { wrapper });
    await waitFor(() => expect(pointRequests.length).toBeGreaterThan(0));
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    for (const r of [...requests, ...pointRequests]) expect(r.query.public).toBeUndefined();
  });
});
