// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { isThetaError } from "@theta/api-client";
import { getCustomEmojis } from "../emojis";

/**
 * EVERY CUSTOM-EMOJI READ IN THE APP WENT THROUGH ONE DEFAULT
 *
 * `getCustomEmojis(ref, limit = 200)` — and `GET /groups/{ref}/emojis` caps
 * `limit` at 100 like every other paged route, so all five call sites 400ed on
 * every request: the reaction picker's custom tab was permanently empty, the
 * composer's `:shortcode:` autocomplete offered nothing and never rendered a
 * chip, and an admin looking at a group with 30 emoji was told there were none
 * and re-uploaded them into `409 shortcodeTaken`.
 *
 * The handler below refuses an out-of-range `limit` exactly as the route's Zod
 * querystring schema does, so the DEFAULT — the value every call site uses — is
 * what is under test, not a value a test picked.
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let seen: URL | null = null;

function emojiRoute(count: number) {
  return http.get("/api/v1/groups/:ref/emojis", ({ request }) => {
    const url = new URL(request.url);
    seen = url;

    const raw = url.searchParams.get("limit");
    const limit = raw === null ? 20 : Number(raw);
    if (raw !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      return HttpResponse.json(
        {
          error: { code: "badRequest", message: "limit: too_big", fields: [] },
          meta,
        },
        { status: 400 }
      );
    }

    const items = Array.from({ length: Math.min(count, limit) }, (_, i) => ({
      shortcode: `tak${i}`,
      url: `https://cdn.example/${i}.png`,
      can: { delete: true },
    }));
    return HttpResponse.json({
      data: items,
      page: { nextCursor: null, prevCursor: null, hasMore: count > items.length },
      meta,
    });
  });
}

describe("getCustomEmojis", () => {
  it("returns the group's emoji instead of 400ing on its own default", async () => {
    server.use(emojiRoute(30));

    const page = await getCustomEmojis(42);

    expect(page.items).toHaveLength(30);
    expect(Number(seen!.searchParams.get("limit"))).toBeLessThanOrEqual(100);
  });

  it("clamps a caller that asks for more than the contract allows", async () => {
    server.use(emojiRoute(30));

    // A caller asking for "everything" must not turn into a request with no
    // document at all — the 200 that shipped is exactly this call.
    const page = await getCustomEmojis(42, 200);

    expect(page.items).toHaveLength(30);
    expect(Number(seen!.searchParams.get("limit"))).toBe(100);
  });

  it("still surfaces a real refusal as a ThetaError", async () => {
    server.use(
      http.get("/api/v1/groups/:ref/emojis", () =>
        HttpResponse.json(
          { error: { code: "membershipRequired", message: "nej", fields: [] }, meta },
          { status: 403 }
        )
      )
    );

    await expect(getCustomEmojis(42)).rejects.toSatisfy((e: unknown) =>
      isThetaError(e, "membershipRequired")
    );
  });
});
