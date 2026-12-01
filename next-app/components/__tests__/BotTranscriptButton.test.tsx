import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { BotTranscriptButton } from "../BotTranscriptButton";

/**
 * The control on a bot reply, jsdom + MSW — real React against a real DOM
 * with the network mocked at the HTTP layer, same strategy as
 * `BotPage.test.tsx`. What matters here is the three answers the route can
 * give (a transcript, a 404, a failure) and that NOTHING is fetched until the
 * button is actually pressed — a feed of bot replies must not cost one request
 * each.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/begivenheder/3",
}));

// The session fact the trace queries gate on (OSO-695). Default: signed in,
// so the MSW-backed cases exercise the fetch; the signed-out case flips it.
const signedIn = vi.hoisted(() => ({ current: true as boolean | undefined }));
vi.mock("@/lib/hooks/useSignedIn", () => ({
  useSignedIn: () => signedIn.current,
}));

const requested: string[] = [];

const server = setupServer(
  http.get("*/api/v1/posts/7/bot/trace", () => {
    requested.push("post-7");
    return HttpResponse.json({
      data: {
        id: 1,
        kind: "feed",
        succeeded: true,
        createdAt: "2026-01-01T10:00:00.000Z",
        transcript: [{ role: "assistant", content: "Der er loppemarked på lørdag." }],
      },
      meta: { requestId: "r" },
    });
  }),
  http.get("*/api/v1/posts/8/bot/trace", () =>
    HttpResponse.json(
      { error: { code: "notFound", message: "Ikke fundet" }, meta: { requestId: "r" } },
      { status: 404 },
    ),
  ),
  http.get("*/api/v1/posts/10/bot/trace", () =>
    HttpResponse.json(
      { error: { code: "unauthenticated", message: "Du skal være logget ind." }, meta: { requestId: "r" } },
      { status: 401 },
    ),
  ),
  http.get("*/api/v1/messages/9/bot/trace", () =>
    HttpResponse.json(
      { error: { code: "internalError", message: "Boom" }, meta: { requestId: "r" } },
      { status: 500 },
    ),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  requested.length = 0;
});
afterAll(() => server.close());

let queryClient: QueryClient;
beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  signedIn.current = true;
});

function renderButton(props: { postId: number } | { messageId: number }) {
  return render(
    <QueryClientProvider client={queryClient}>
      <BotTranscriptButton {...props} />
    </QueryClientProvider>,
  );
}

const OPEN = "Se hvordan botten nåede frem til svaret";

describe("BotTranscriptButton", () => {
  it("fetches nothing until the button is pressed", async () => {
    renderButton({ postId: 7 });
    await act(async () => {});

    expect(requested).toEqual([]);
  });

  it("opens the transcript for the reply it is drawn on", async () => {
    renderButton({ postId: 7 });

    await act(async () => {
      screen.getByLabelText(OPEN).click();
    });

    expect(await screen.findByText("Der er loppemarked på lørdag.")).toBeInTheDocument();
    expect(requested).toEqual(["post-7"]);
  });

  it("says a reply has no stored transcript, rather than reading a 404 as a failure", async () => {
    renderButton({ postId: 8 });

    await act(async () => {
      screen.getByLabelText(OPEN).click();
    });

    expect(
      await screen.findByText("Der er ikke gemt nogen transskription for dette svar."),
    ).toBeInTheDocument();
  });

  it("reports a real failure as one — an absence and an error are not the same answer", async () => {
    renderButton({ messageId: 9 });

    await act(async () => {
      screen.getByLabelText(OPEN).click();
    });

    // `retryUnlessRefused` (OSO-695 fix round) retries a 5xx twice with
    // backoff before settling — a refusal is final, a failure is not — so
    // this answer takes a few seconds to become an error.
    expect(
      await screen.findByText("Transskriptionen kunne ikke hentes. Prøv igen.", undefined, {
        timeout: 8_000,
      }),
    ).toBeInTheDocument();
  }, 15_000);

  /**
   * OSO-695: signed out, the transcript is a 401 — it can list the group's
   * members. A bot reply in a public event's discussion is readable signed
   * out, so this is a real reader, and a 401 is not "try again". This case
   * is the session that lapsed mid-visit: `/me` still says signed in, the
   * query fires, and the API refuses it.
   */
  it("asks a lapsed-session reader to log in, rather than reporting a failure", async () => {
    renderButton({ postId: 10 });

    await act(async () => {
      screen.getByLabelText(OPEN).click();
    });

    expect(await screen.findByRole("link", { name: "Log ind" })).toBeInTheDocument();
    expect(screen.queryByText("Transskriptionen kunne ikke hentes. Prøv igen.")).toBeNull();
  });

  /**
   * And the ordinary signed-out reader — `/me` has answered null — is not
   * even asked for: the query is gated off (the 401 is already known), the
   * dialog says to log in, and nothing reads as "no transcript".
   */
  it("fetches nothing for a signed-out reader, and asks them to log in", async () => {
    signedIn.current = false;
    renderButton({ postId: 7 });

    await act(async () => {
      screen.getByLabelText(OPEN).click();
    });

    expect(await screen.findByRole("link", { name: "Log ind" })).toBeInTheDocument();
    expect(requested).toEqual([]);
    expect(
      screen.queryByText("Der er ikke gemt nogen transskription for dette svar."),
    ).toBeNull();
  });
});
