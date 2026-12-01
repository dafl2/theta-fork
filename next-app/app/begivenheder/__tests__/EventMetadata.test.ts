import { describe, it, expect, vi } from "vitest";

/**
 * THE CARD AN EVENT LINK MAKES — OSO-394
 *
 * The share button's whole job is to put this URL somewhere it will be
 * unfurled, so the preview is part of the feature rather than a nicety. Two
 * properties are worth pinning:
 *
 *  1. A REAL CARD NAMES THE EVENT AND WHEN IT IS — the generic "Theta / Find
 *     dit fællesskab" was what a shared event link drew before this route had
 *     metadata of its own.
 *  2. A 404 FALLS BACK, and it is the ROUTE that decides. `GET /events/{id}`
 *     is viewer-scoped, so an anonymous scraper is already refused everything
 *     it may not see; this file must not add a second privacy rule of its own,
 *     and must not name an event the API declined to describe.
 */

const GET = vi.fn();
vi.mock("@/lib/api/theta-server", () => ({
  thetaServerApi: async () => ({ http: { GET } }),
}));

vi.mock("@/lib/standard-emojis", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/standard-emojis")>();
  return { ...actual, loadEmojiCatalog: vi.fn(actual.loadEmojiCatalog) };
});

import { generateMetadata } from "../[id]/(detalje)/page";
import { loadEmojiCatalog } from "@/lib/standard-emojis";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("event metadata", () => {
  it("names the event, and says when and where it is", async () => {
    GET.mockResolvedValue({
      data: {
        data: {
          title: "Fællesspisning",
          // 17.00 in Copenhagen, written as the instant the API serves.
          startsAt: "2026-09-11T15:00:00.000Z",
          location: "Bibliotekssalen",
        },
      },
    });

    const meta = await generateMetadata(params("8"));

    expect(meta.title).toBe("Fællesspisning");
    expect(meta.openGraph?.title).toBe("Fællesspisning");
    /**
     * THE ZONE IS PINNED, not the machine's. This runs on a server that is
     * very likely on UTC, and 15:00Z is 17.00 in the zone the event is in —
     * so a preview built from the local clock would be two hours out, and an
     * event just after midnight would be on the wrong DAY.
     */
    expect(meta.openGraph).toMatchObject({
      description: "Fredag d. 11. september 2026 kl. 17.00 · Bibliotekssalen",
    });
  });

  it("leaves the place out when there is none", async () => {
    GET.mockResolvedValue({
      data: {
        data: {
          title: "Onlinemøde",
          startsAt: "2026-09-11T15:00:00.000Z",
          location: null,
        },
      },
    });

    const meta = await generateMetadata(params("9"));

    expect(meta.openGraph).toMatchObject({
      description: "Fredag d. 11. september 2026 kl. 17.00",
    });
  });

  /**
   * SHORTCODES ARE RESOLVED, in the tab AND on the card. `useTitle` used to do
   * this for every title on the client and this route no longer calls it — so
   * a raw `event.title` put the literal ":tada:" on the one surface the whole
   * file exists to improve.
   */
  it("resolves emoji shortcodes in the title", async () => {
    GET.mockResolvedValue({
      data: {
        data: {
          title: "Sommerfest :tada:",
          startsAt: "2026-09-11T15:00:00.000Z",
          location: null,
        },
      },
    });

    const meta = await generateMetadata(params("10"));

    expect(meta.title).toBe("Sommerfest 🎉");
    expect(meta.openGraph?.title).toBe("Sommerfest 🎉");
  });

  /** OSO-754: a failed catalog import used to drop the whole card for GENERIC. */
  it("keeps the event's card, shortcode unresolved, when the emoji catalog fails to load", async () => {
    GET.mockResolvedValue({
      data: {
        data: {
          title: "Sommerfest :tada:",
          startsAt: "2026-09-11T15:00:00.000Z",
          location: null,
        },
      },
    });
    vi.mocked(loadEmojiCatalog).mockRejectedValueOnce(new Error("chunk gone"));

    const meta = await generateMetadata(params("10"));

    expect(meta.title).toBe("Sommerfest :tada:");
    expect(meta.openGraph).toMatchObject({
      title: "Sommerfest :tada:",
      description: "Fredag d. 11. september 2026 kl. 17.00",
    });
  });

  it("falls back to the generic card when the event is a 404", async () => {
    // Which is also what a PRIVATE event looks like to a scraper: the route
    // refuses it, so there is nothing here to leak.
    GET.mockResolvedValue({ error: { status: 404 } });

    const meta = await generateMetadata(params("8"));

    /**
     * AND STILL NAMES THE TAB. The fallback is not only a scraper's path: an
     * SSR-only failure renders the real page with this metadata, and without a
     * `title` the tab would read the root layout's "Theta". A bare string, so
     * the root template makes it "Begivenhed | Theta" — what `useTitle` said.
     */
    expect(meta.title).toBe("Begivenhed");
    expect(meta.openGraph?.title).toBe("Theta");
    expect(meta.openGraph).toMatchObject({ description: "Find dit fællesskab" });
  });

  // Each case sets the implementation outright, so there is no `mockReset`
  // between them — a reset mock given a throwing implementation reports the
  // throw as an unhandled error even though `generateMetadata` catches it.
  it("falls back to the generic card when the lookup throws", async () => {
    GET.mockImplementation(() => {
      throw new Error("backend down");
    });

    const meta = await generateMetadata(params("8"));

    expect(meta.title).toBe("Begivenhed");
    expect(meta.openGraph?.title).toBe("Theta");
  });
});

/** OSO-785: the sign-up page is the link an organizer passes on — the event's card, its cover, "Tilmeld dig". */
describe("event sign-up page metadata", () => {
  it("puts \"Tilmeld dig\" in front of the date and shows the cover", async () => {
    const { generateMetadata: signupMetadata } = await import("../[id]/tilmeld/page");
    GET.mockResolvedValue({
      data: {
        data: {
          title: "Sommerfest",
          startsAt: "2026-09-11T15:00:00.000Z",
          location: null,
          coverUrl: "/api/v1/media/5/cover",
        },
      },
    });

    const meta = await signupMetadata(params("11"));

    expect(meta.openGraph).toMatchObject({
      title: "Sommerfest",
      description: "Tilmeld dig · Fredag d. 11. september 2026 kl. 17.00",
      images: ["/api/v1/media/5/cover"],
    });
  });
});
