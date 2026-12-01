// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKEND_URL } from "@/lib/backend-url";

/**
 * THE INVITATION LINK'S PICTURE — OSO-1556
 *
 * Drawn for real (satori + resvg), because the failure this guards is a
 * picture that does not draw: a scraper that gets an error shows no card.
 */

const GET = vi.fn();
vi.mock("@/lib/api/theta-server", () => ({
  thetaServerApi: async () => ({ http: { GET } }),
}));
const rootImage = vi.fn(async () => new Response("root"));
vi.mock("@/app/opengraph-image", () => ({ default: () => rootImage() }));

import Image from "../[token]/opengraph-image";

// A 1x1 PNG: enough for the picture to embed.
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const LINK = {
  groupName: "Haveklubben",
  groupSlug: "123456789012345",
  groupId: 123456789012345,
  groupPrivacyLevel: "private_group",
  groupCoverImageUrl: "/api/v1/media/7/sq192",
  groupDescriptionHtml: null,
  inviter: {
    name: "Bjørn",
    avatar: { small: "/a/48.png", medium: "/a/96.png", large: "/a/256.png" },
  },
  alsoJoins: [],
  parentRequired: null,
};

const realFetch = globalThis.fetch;

/** The backend's images; anything else (satori loads its own wasm by fetch) passes through. */
function stubImages(ok: boolean, type = "image/png") {
  const fetched: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (!String(url).startsWith(BACKEND_URL)) return realFetch(url, init);
      fetched.push(String(url));
      return ok
        ? new Response(PIXEL, { headers: { "content-type": type } })
        : new Response("nope", { status: 404 });
    }),
  );
  return fetched;
}

const draw = () => Image({ params: Promise.resolve({ token: "t0ken" }) });

async function expectPng(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("image/png");
  const bytes = Buffer.from(await res.arrayBuffer());
  expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  // IHDR: width and height, big-endian, at bytes 16 and 20.
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1200, 630]);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("invitation link picture", () => {
  it("draws the cover and the inviter's face from the backend, and keeps the token out of indexes", async () => {
    GET.mockResolvedValue({ data: { data: LINK } });
    const fetched = stubImages(true);

    const res = await draw();

    await expectPng(res);
    expect(fetched).toEqual([`${BACKEND_URL}/api/v1/media/7/sq192`, `${BACKEND_URL}/a/256.png`]);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("cache-control")).toContain("max-age=3600");
  });

  it("still draws when the cover and the face cannot be fetched", async () => {
    GET.mockResolvedValue({ data: { data: LINK } });
    stubImages(false);

    await expectPng(await draw());
  });

  it("draws without a cover or an inviter", async () => {
    GET.mockResolvedValue({ data: { data: { ...LINK, groupCoverImageUrl: null, inviter: null } } });
    const fetched = stubImages(true);

    await expectPng(await draw());
    expect(fetched).toEqual([]);
  });

  it("draws the tile and the initials for a picture satori cannot size (an AVIF upload)", async () => {
    GET.mockResolvedValue({ data: { data: LINK } });
    stubImages(true, "image/avif");

    await expectPng(await draw());
  });

  it("is the generic card for a token that does not resolve, cached for an hour, not a year", async () => {
    GET.mockResolvedValue({ error: { status: 404 } });

    const res = await draw();
    expect(await res.text()).toBe("root");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600, no-transform");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
  });
});
