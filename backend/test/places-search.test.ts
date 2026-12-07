import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reportError } from "../src/sentry.ts";
import { resetConfig } from "../src/config.ts";
import { searchPlaces } from "../src/modules/places/search.ts";
import { buildServer } from "../src/server.ts";
import { closeFactories, createUser } from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * OSO-1342: `GET /places/search`, a proxy for Dataforsyningen's GSearch
 * `husnummer`. fetch is always stubbed; the provider is never called from here.
 * The fixture is built from GSearch's documented model (see search.ts).
 */

vi.mock("../src/sentry.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/sentry.ts")>()),
  reportError: vi.fn(),
}));

const FIXTURE = readFileSync(new URL("./fixtures/gsearch-husnummer.json", import.meta.url), "utf8");
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const ok = (body: string = FIXTURE) =>
  vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } }));

let app: FastifyInstance;
const savedToken = process.env.DATAFORSYNINGEN_TOKEN;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await closeFactories();
});
beforeEach(() => {
  process.env.DATAFORSYNINGEN_TOKEN = "test-token";
  resetConfig();
});
afterEach(() => {
  if (savedToken === undefined) delete process.env.DATAFORSYNINGEN_TOKEN;
  else process.env.DATAFORSYNINGEN_TOKEN = savedToken;
  resetConfig();
  vi.unstubAllGlobals();
});

describe("searchPlaces", () => {
  it("maps hits to a label and a point inside Denmark", async () => {
    const fetchImpl = ok();
    const hits = await searchPlaces("Rådhuspladsen 2", fetchImpl as unknown as typeof fetch);
    expect(hits).toHaveLength(3);
    expect(hits[0]).toEqual({
      label: "Rådhuspladsen 2, 1550 København V",
      point: { lat: 55.6761, lng: 12.5683 },
    });
    for (const h of hits) {
      expect(h.point.lat).toBeGreaterThan(54.4);
      expect(h.point.lat).toBeLessThan(57.9);
    }
    const url = new URL(String((fetchImpl.mock.calls[0] as unknown[])[0]));
    expect(url.pathname.endsWith("/husnummer")).toBe(true);
    expect(url.searchParams.get("q")).toBe("Rådhuspladsen 2");
    expect(url.searchParams.get("srid")).toBe("4326");
    expect(url.searchParams.get("limit")).toBe("8");
    expect(url.searchParams.get("token")).toBe("test-token");
  });

  it("rounds a hit's point to six decimals, as a stored pin is", async () => {
    const body = FIXTURE.replace("[[12.5683, 55.6761]]", "[[12.56831234567, 55.67614321987]]");
    const hits = await searchPlaces("Rådhuspladsen 2", ok(body) as unknown as typeof fetch);
    expect(hits[0]!.point).toEqual({ lat: 55.676143, lng: 12.568312 });
  });

  it("returns [] for fewer than 2 characters after trimming, without a fetch", async () => {
    const fetchImpl = ok();
    expect(await searchPlaces("  a ", fetchImpl as unknown as typeof fetch)).toEqual([]);
    expect(await searchPlaces("", fetchImpl as unknown as typeof fetch)).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("drops hits without a usable point instead of failing", async () => {
    const body = JSON.stringify([
      { visningstekst: "Ingen geometri 1" },
      { visningstekst: "Udenfor 2", geometri: { type: "MultiPoint", coordinates: [[0, 0]] } },
      ...JSON.parse(FIXTURE).slice(0, 1),
    ]);
    const hits = await searchPlaces("Rådhus", ok(body) as unknown as typeof fetch);
    expect(hits.map((h) => h.label)).toEqual(["Rådhuspladsen 2, 1550 København V"]);
  });

  it("answers placesUnavailable on a provider 500", async () => {
    const fetchImpl = vi.fn(async () => new Response("boom", { status: 500 }));
    await expect(searchPlaces("Rådhus", fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({
      code: "placesUnavailable",
      cause: { message: "GSearch 500" },
    });
  });

  it("answers placesUnavailable on a network error or timeout", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    await expect(searchPlaces("Rådhus", fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({
      code: "placesUnavailable",
      cause: { message: "GSearch unreachable: TimeoutError" },
    });
  });

  it("says why in the cause, without the token or the address", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    const cases: [() => Promise<Response>, string][] = [
      [async () => new Response("slow down", { status: 429 }), "GSearch 429"],
      [async () => new Response("<html>", { status: 200 }), "GSearch 200: body SyntaxError"],
      [async () => new Response("{}", { status: 200 }), "GSearch 200: not a JSON list"],
      [async () => Promise.reject(refused), "GSearch unreachable: TypeError ECONNRESET"],
    ];
    for (const [impl, why] of cases) {
      const err = await searchPlaces("Vestergade 12", vi.fn(impl) as unknown as typeof fetch).catch((e: Error) => e);
      expect(err).toMatchObject({ code: "placesUnavailable", cause: { message: why } });
      expect(String((err as Error).cause)).not.toMatch(/test-token|Vestergade/);
    }
  });

  it("answers placesUnavailable without a token, and does not fetch", async () => {
    delete process.env.DATAFORSYNINGEN_TOKEN;
    resetConfig();
    const fetchImpl = ok();
    await expect(searchPlaces("Rådhus", fetchImpl as unknown as typeof fetch)).rejects.toMatchObject({
      code: "placesUnavailable",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("GET /places/search", () => {
  it("is 401 for an anonymous caller", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/places/search?q=Rådhus", headers: CLIENT });
    expect(res.statusCode).toBe(401);
  });

  it("returns the hits to a signed-in caller", async () => {
    vi.stubGlobal("fetch", ok());
    const cookie = await signIn((await createUser()).id);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/places/search?q=${encodeURIComponent("Rådhuspladsen 2")}`,
      headers: { ...CLIENT, cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(3);
    expect(res.json().data[0].label).toBe("Rådhuspladsen 2, 1550 København V");
  });

  it("is 503 placesUnavailable when no token is configured", async () => {
    vi.mocked(reportError).mockClear();
    const logged: string[] = [];
    const quiet = await buildServer({ logStream: { write: (m: string) => void logged.push(m) } as never });
    await quiet.ready();
    delete process.env.DATAFORSYNINGEN_TOKEN;
    resetConfig();
    const fetchSpy = ok();
    vi.stubGlobal("fetch", fetchSpy);
    const cookie = await signIn((await createUser()).id);
    const res = await quiet.inject({
      method: "GET",
      url: "/api/v1/places/search?q=R%C3%A5dhus",
      headers: { ...CLIENT, cookie },
    });
    await quiet.close();
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("placesUnavailable");
    expect(reportError).not.toHaveBeenCalled();
    expect(logged.join("")).not.toContain("api/v1 error");
  });

  it("never logs the typed address", async () => {
    vi.stubGlobal("fetch", ok());
    const lines: string[] = [];
    const logged = await buildServer({ logStream: { write: (l: string) => void lines.push(l) } as never });
    await logged.ready();
    const cookie = await signIn((await createUser()).id);
    await logged.inject({
      method: "GET",
      url: "/api/v1/places/search?q=Vestergade%2012",
      headers: { ...CLIENT, cookie },
    });
    await logged.close();
    expect(lines.some((l) => l.includes("/places/search"))).toBe(true);
    expect(lines.filter((l) => l.includes("Vestergade") || l.includes("q="))).toEqual([]);
  });
});
