import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { lookupLocation, locationLabel } from "@/lib/locations";
import { NearestList } from "../NearestList";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { http: { GET: get } },
  dataOf: (r: { data: unknown }) => r.data,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const group = (id: number, name: string, baseLocation: string | null = null) =>
  ({
    id,
    name,
    slug: `g${id}`,
    memberCount: 3,
    privacyLevel: "public_group",
    coverImageUrl: null,
    descriptionHtml: null,
    viewerMembership: null,
    baseLocation,
    depth: 1,
    ancestors: [],
  }) as unknown as Group;

const answer = (data: unknown) => get.mockResolvedValue({ data });

vi.mock("@/lib/hooks/useCurrentUser", () => ({ useMe: () => ({ data: { id: 7 } }) }));

function renderList(q?: string, publicOnly?: boolean) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NearestList q={q} publicOnly={publicOnly} />
    </QueryClientProvider>,
  );
}

let geo: { getCurrentPosition: ReturnType<typeof vi.fn> };
beforeEach(() => {
  get.mockReset();
  // Present, so a call would be seen: Theta must never ask for the position.
  geo = { getCurrentPosition: vi.fn() };
  Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
});

describe("NearestList", () => {
  it("answers from the profile area and never asks for the position", async () => {
    answer({
      origin: { point: { lat: 55.5, lng: 11.5 }, approximate: true },
      near: [{ group: group(1, "Strik"), distanceM: 2300 }],
      inYourArea: [group(2, "Hele byen", "kommune:0101")],
    });
    renderList();
    expect(await screen.findByText("ca. 2,3 km")).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith("/groups/near", { params: { query: {} } });
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.getByText("Ud fra midten af dit område")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Nær dig" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "I dit område" })).toBeTruthy();
    expect(screen.getByText(locationLabel(lookupLocation("kommune:0101")!, "da"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Brug min position" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Vælg område" })).toBeNull();
  });

  it("origin null: the prompt and a link to pick the area on the profile, no sections", async () => {
    answer({ origin: null, near: [], inYourArea: [] });
    renderList();
    expect(await screen.findByText("Vælg dit område på din profil for at se grupper nær dig")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Vælg område" }).getAttribute("href")).toBe("/profil/7?rediger=1");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(geo.getCurrentPosition).not.toHaveBeenCalled();
  });

  it("filters both sections by the search and says so when nothing is left", async () => {
    answer({
      origin: { point: { lat: 1, lng: 1 }, approximate: true },
      near: [{ group: group(1, "Strikkeklubben"), distanceM: 100 }, { group: group(3, "Skak"), distanceM: 200 }],
      inYourArea: [group(2, "Hele byen", "kommune:0101")],
    });
    const { unmount } = renderList("STRIK");
    expect(await screen.findByText("Strikkeklubben")).toBeTruthy();
    expect(screen.queryByText("Skak")).toBeNull();
    expect(screen.queryByRole("heading", { name: "I dit område" })).toBeNull();
    unmount();
    renderList("zzz");
    expect(await screen.findByText("Ingen grupper fundet")).toBeTruthy();
  });

  it("an origin with nothing near says no groups found", async () => {
    answer({ origin: { point: { lat: 1, lng: 2 }, approximate: true }, near: [], inYourArea: [] });
    renderList();
    expect(await screen.findByText("Ingen grupper fundet")).toBeTruthy();
  });

  it("a failed request ends the loader with an error and a retry, not the empty text", async () => {
    get.mockRejectedValue(new Error("boom"));
    renderList();
    expect(await screen.findByText("Grupperne kunne ikke indlæses.")).toBeTruthy();
    expect(screen.queryByText("Ingen grupper fundet")).toBeNull();
    get.mockReset();
    answer({ origin: { point: { lat: 1, lng: 1 }, approximate: true }, near: [{ group: group(1, "Strik"), distanceM: 100 }], inYourArea: [] });
    screen.getByRole("button", { name: "Prøv igen" }).click();
    expect(await screen.findByText("Strik")).toBeTruthy();
  });

  it("ties the distance line to the card link", async () => {
    answer({ origin: { point: { lat: 55.5, lng: 11.5 }, approximate: true }, near: [{ group: group(1, "Strik"), distanceM: 2300 }], inYourArea: [] });
    renderList();
    const line = await screen.findByText("ca. 2,3 km");
    expect(screen.getByRole("link").getAttribute("aria-describedby")).toBe(line.id);
  });

  it("asks for the public groups only under Kun offentlige (OSO-1430)", async () => {
    answer({ origin: null, near: [], inYourArea: [] });
    renderList(undefined, true);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(get).toHaveBeenLastCalledWith("/groups/near", { params: { query: { public: "true" } } });
  });
});
