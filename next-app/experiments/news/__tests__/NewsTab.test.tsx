import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { NewsItem, NewsPrefs, NewsSource } from "@theta/api-client";
import { NewsPanel } from "../NewsTab";

/**
 * THE NYHEDER TAB (OSO-1075): chips from `GET /news/prefs`, a list per chip
 * from `GET /news`, settings saved whole with `PUT /news/prefs`. Only the
 * transport is mocked; the queries are real.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
let userId = 7;
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: { id: userId } }) }));

const SOURCES: NewsSource[] = [
  { id: "dr", name: "DR", kind: "press", coverage: "national", iconUrl: "https://icons.example/dr.png" },
  { id: "politi-midtvestjylland", name: "Midt- og Vestjyllands Politi", kind: "police", coverage: "local", iconUrl: "https://icons.example/politi-midtvestjylland.png" },
  { id: "tvmidtvest", name: "TV MIDTVEST", kind: "press", coverage: "local", iconUrl: "https://icons.example/tvmidtvest.png" },
  { id: "politi-oestjylland", name: "Østjyllands Politi", kind: "police", coverage: "local", iconUrl: "https://icons.example/politi-oestjylland.png" },
];

const PREFS: NewsPrefs = {
  kommuner: ["kommune:0740", "kommune:0657", "kommune:0751", "kommune:0727", "kommune:0746"],
  mutedSourceIds: [],
  chips: [
    { kind: "local", kommuner: ["kommune:0740", "kommune:0657"], sourceIds: ["politi-midtvestjylland", "tvmidtvest"] },
    { kind: "local", kommuner: ["kommune:0751", "kommune:0727", "kommune:0746"], sourceIds: ["politi-oestjylland"] },
    { kind: "national", kommuner: [], sourceIds: ["dr"] },
    { kind: "all", kommuner: [], sourceIds: ["dr", "politi-midtvestjylland", "tvmidtvest", "politi-oestjylland"] },
  ],
  // The four categories (OSO-1119), still on the wire for older apps; the tab reads the chips.
  categories: [],
};

const ITEMS: NewsItem[] = [
  {
    id: 1,
    sourceId: "politi-midtvestjylland",
    url: "https://politi.dk/sag",
    title: "Færdselsuheld på rute 15",
    summary: null,
    imageUrl: null,
    publishedAt: "2026-10-20T06:00:00Z",
    updatedAt: "2026-01-02T10:05:00Z",
  },
  {
    id: 2,
    sourceId: "tvmidtvest",
    url: "https://tvmidtvest.dk/a",
    title: "Ny skole i Silkeborg",
    summary: "Et resumé",
    imageUrl: null,
    publishedAt: "2026-10-20T05:00:00Z",
    updatedAt: null,
  },
];

let prefs: NewsPrefs;
let saved: NewsPrefs | null;
const PAGE = { nextCursor: null, prevCursor: null, hasMore: false };
const ok = (data: unknown) => ({
  data: { data, page: PAGE, meta: { requestId: "r" } },
  response: new Response(null, { status: 200 }),
});
const mockGET = vi.fn<(path: string, init?: unknown) => Promise<ReturnType<typeof ok>>>(async (path) =>
  path === "/news/prefs" ? ok(prefs) : path === "/news/sources" ? ok(SOURCES) : ok(ITEMS),
);
// Answers with `saved` when a case sets it, else with what was sent (the chips as they were).
const mockPUT = vi.fn<(path: string, init: { body: object }) => Promise<ReturnType<typeof ok>>>(async (_path, init) => {
  prefs = saved ?? { ...prefs, ...init.body };
  return ok(prefs);
});
vi.mock("@/lib/api/theta", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/theta")>()),
  thetaApi: {
    http: {
      GET: (path: string, init?: unknown) => mockGET(path, init),
      PUT: (path: string, init: { body: object }) => mockPUT(path, init),
    },
  },
}));

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NewsPanel tab="news" />
    </QueryClientProvider>,
  );
}

/** The `sources` of every `GET /news` so far. */
const newsAsked = () =>
  mockGET.mock.calls
    .filter(([path]) => path === "/news")
    .map(([, init]) => (init as { params: { query: { sources: string } } }).params.query.sources);

const chip = (name: string) => within(screen.getByRole("group", { name: "Vis nyheder fra" })).getByRole("button", { name });

beforeEach(() => {
  cleanup();
  localStorage.clear();
  mockGET.mockClear();
  mockPUT.mockClear();
  prefs = PREFS;
  saved = null;
  userId = 7;
});

describe("the Nyheder tab", () => {
  it("names a local chip by its kommuner and opens on the first one", async () => {
    renderTab();
    expect(await screen.findByRole("button", { name: "Silkeborg og Herning" })).toHaveAttribute("aria-pressed", "true");
    expect(chip("Aarhus, Odder og Skanderborg")).toHaveAttribute("aria-pressed", "false");
    const names = within(screen.getByRole("group", { name: "Vis nyheder fra" }))
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names).toEqual(["Silkeborg og Herning", "Aarhus, Odder og Skanderborg", "Danmark", "Alle"]);
    await screen.findByText("Ny skole i Silkeborg");
    expect(newsAsked()).toEqual(["politi-midtvestjylland,tvmidtvest"]);
    // Each card carries its outlet's icon, the police's slim one too.
    const icons = [...document.querySelectorAll("article img")].map((img) => img.getAttribute("src"));
    expect(icons).toEqual(["https://icons.example/politi-midtvestjylland.png", "https://icons.example/tvmidtvest.png"]);

    // Another chip never shows this one's cards while its own load.
    fireEvent.click(chip("Danmark"));
    expect(screen.queryByText("Ny skole i Silkeborg")).toBeNull();
  });

  it("remembers the chosen chip per member on this device, and falls back when it is gone", async () => {
    const first = renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Danmark" }));
    expect(chip("Danmark")).toHaveAttribute("aria-pressed", "true");
    // The key the app uses too: kind, then the chip's kommuner.
    expect(localStorage.getItem("theta:news:chip:7")).toBe("national:");
    await waitFor(() => expect(newsAsked()).toContain("dr"));
    first.unmount();

    renderTab();
    expect(await screen.findByRole("button", { name: "Danmark" })).toHaveAttribute("aria-pressed", "true");
    cleanup();

    // The next member on this computer gets their own default, not the choice.
    userId = 8;
    renderTab();
    expect(await screen.findByRole("button", { name: "Silkeborg og Herning" })).toHaveAttribute("aria-pressed", "true");
    cleanup();
    userId = 7;

    // A chip for kommuner the reader no longer has: the default instead.
    localStorage.setItem("theta:news:chip:7", "local:kommune:0101");
    renderTab();
    expect(await screen.findByRole("button", { name: "Silkeborg og Herning" })).toHaveAttribute("aria-pressed", "true");
  });

  it("never asks /news for a chip with no outlets left: that would mean every outlet", async () => {
    prefs = {
      ...PREFS,
      mutedSourceIds: ["politi-midtvestjylland", "tvmidtvest"],
      chips: [{ ...PREFS.chips[0]!, sourceIds: [] }, ...PREFS.chips.slice(1)],
    };
    renderTab();
    expect(await screen.findByText(/Du har slået alle medier her fra/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(newsAsked()).toEqual([]);
  });

  it("says there is nothing yet for a chip with outlets but no items", async () => {
    mockGET.mockImplementation(async (path) =>
      path === "/news/prefs" ? ok(prefs) : path === "/news/sources" ? ok(SOURCES) : ok([]),
    );
    renderTab();
    expect(await screen.findByText("Der er ingen nyheder her lige nu.")).toBeInTheDocument();
    mockGET.mockImplementation(async (path) =>
      path === "/news/prefs" ? ok(prefs) : path === "/news/sources" ? ok(SOURCES) : ok(ITEMS),
    );
  });

  it("with no kommune: Alle, and a card that opens the settings and can be put away for good", async () => {
    prefs = { kommuner: [], mutedSourceIds: [], chips: PREFS.chips.slice(2), categories: [] };
    renderTab();
    expect(await screen.findByRole("button", { name: "Alle" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Vælg din kommune for at få lokale nyheder")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Vælg kommune" }));
    const dialog = screen.getByRole("dialog", { name: "Indstil Nyheder" });
    expect(within(dialog).getByText("Du har ikke valgt nogen kommune endnu.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Annullér" }));

    fireEvent.click(screen.getByRole("button", { name: "Skjul: Vælg din kommune for at få lokale nyheder" }));
    expect(screen.queryByText("Vælg din kommune for at få lokale nyheder")).toBeNull();
    cleanup();
    renderTab();
    await screen.findByRole("button", { name: "Alle" });
    expect(screen.queryByText("Vælg din kommune for at få lokale nyheder")).toBeNull();
  });

  it("saves the settings whole, and the chips follow the answer", async () => {
    prefs = { ...PREFS, kommuner: ["kommune:0740", "kommune:0657"], chips: [PREFS.chips[0]!, ...PREFS.chips.slice(2)] };
    saved = {
      kommuner: ["kommune:0740", "land:gl"],
      mutedSourceIds: ["dr"],
      chips: [
        { kind: "local", kommuner: ["kommune:0740"], sourceIds: ["tvmidtvest"] },
        { kind: "local", kommuner: ["land:gl"], sourceIds: [] },
        { kind: "national", kommuner: [], sourceIds: [] },
        { kind: "all", kommuner: [], sourceIds: ["tvmidtvest"] },
      ],
      categories: [],
    };
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Indstillinger" }));
    const dialog = screen.getByRole("dialog", { name: "Indstil Nyheder" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Fjern Herning" }));
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Tilføj kommune" }), {
      target: { value: "land:gl" },
    });
    // Outlets in groups, by what the server says each one is.
    const national = within(dialog).getByRole("group", { name: "Landsdækkende" });
    expect(within(within(dialog).getByRole("group", { name: "Politi" })).getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(within(national).getByRole("checkbox", { name: "DR" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Gem" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockPUT).toHaveBeenCalledWith("/news/prefs", {
      body: { kommuner: ["kommune:0740", "land:gl"], mutedSourceIds: ["dr"] },
    });
    expect(chip("Silkeborg")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Grønland")).toBeInTheDocument();
  });

  it("draws a police message as a slim card with its update, and Færre fra mutes the outlet", async () => {
    renderTab();
    const police = (await screen.findByText("Færdselsuheld på rute 15")).closest("article")!;
    expect(within(police).getByText("Politi")).toBeInTheDocument();
    expect(within(police).getByText("Midt- og Vestjyllands Politi")).toBeInTheDocument();
    expect(within(police).getByText(/^Opdateret 2\. januar/)).toBeInTheDocument();
    // Updated: only "Opdateret …", not the same moment as "for 3 t." too.
    expect(police.querySelector("time")).toBeNull();
    expect(within(police).getByRole("link")).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(police).queryByRole("button", { name: "Del i en gruppe" })).toBeNull();

    // An article keeps the full card.
    const article = screen.getByText("Ny skole i Silkeborg").closest("article")!;
    expect(within(article).getByRole("button", { name: "Del i en gruppe" })).toBeInTheDocument();
    expect(article.querySelector("time")).toHaveAttribute("datetime", "2026-10-20T05:00:00Z");

    // Two quick taps: the second PUT is built from the first one's answer, so both count.
    fireEvent.click(within(police).getByRole("button", { name: "Færre fra Midt- og Vestjyllands Politi" }));
    fireEvent.click(within(article).getByRole("button", { name: "Færre fra TV MIDTVEST" }));
    await waitFor(() => expect(mockPUT).toHaveBeenCalledTimes(2));
    expect(mockPUT.mock.calls.map(([, init]) => init.body)).toEqual([
      { kommuner: PREFS.kommuner, mutedSourceIds: ["politi-midtvestjylland"] },
      { kommuner: PREFS.kommuner, mutedSourceIds: ["politi-midtvestjylland", "tvmidtvest"] },
    ]);
  });

  it("says so when a Færre fra did not save", async () => {
    mockPUT.mockRejectedValueOnce(new Error("offline"));
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Færre fra TV MIDTVEST" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Noget gik galt. Prøv igen.");
  });

  it("saves the dialog's outlet changes onto the latest list, keeping a Færre fra made meanwhile", async () => {
    renderTab();
    fireEvent.click(await screen.findByRole("button", { name: "Indstillinger" }));
    const dialog = screen.getByRole("dialog", { name: "Indstil Nyheder" });
    // Saved after the dialog took its copy (still saving as it opened, say).
    fireEvent.click(screen.getByRole("button", { name: "Færre fra TV MIDTVEST" }));
    await waitFor(() => expect(mockPUT).toHaveBeenCalledTimes(1));

    fireEvent.click(within(dialog).getByRole("checkbox", { name: "DR" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Gem" }));
    await waitFor(() => expect(mockPUT).toHaveBeenCalledTimes(2));
    expect(mockPUT.mock.calls[1]![1].body).toEqual({ kommuner: PREFS.kommuner, mutedSourceIds: ["tvmidtvest", "dr"] });
  });
});
