import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";

/**
 * THE OPEN INVITATION LINK, FROM THE OUTSIDE — OSO-409
 *
 * The landing page is the only screen in the app a total stranger is meant to
 * reach on purpose, so what it says is a security surface, not just copy:
 *
 *  1. SIGNING UP DOES NOT SIGN YOU IN. The server answers `202` and mails an
 *     activation link, because a link anybody may hold proves no address. A
 *     page that routed into the feed on success would be lying about what
 *     happened.
 *  2. THE SAME SCREEN FOR A TAKEN ADDRESS. The server deliberately refuses to
 *     say whether the address already had an account; a page that rendered
 *     "you already have an account" would hand back the oracle the route just
 *     spent a 202 to withhold.
 *  3. A REVOKED LINK NAMES NO GROUP. Revoked and never-existed are one 404,
 *     and the screen must not name the group it used to point at.
 */

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useParams: () => ({ token: "t0ken" }),
}));

import InviteLinkClient from "../[token]/InviteLinkClient";

const registrations: unknown[] = [];
let linkStatus = 200;
let signedIn = false;

const server = setupServer(
  http.get("*/api/v1/me", () =>
    signedIn
      ? HttpResponse.json({
          data: {
            id: 7,
            name: "Med Lem",
            email: "med@example.com",
            avatarUrl: null,
            unreadNotifications: 0,
            unreadMessages: 0,
            pendingMessageRequests: 0,
            isStaff: false,
            can: {},
          },
          meta: { requestId: "r" },
        })
      : HttpResponse.json({ data: null, meta: { requestId: "r" } }),
  ),
  http.get("*/api/v1/invite-links/token/t0ken", () =>
    linkStatus === 200
      ? HttpResponse.json({
          data: { groupName: "Grøn Gade", groupSlug: "groen-gade" },
          meta: { requestId: "r" },
        })
      : HttpResponse.json(
          { type: "about:blank", title: "Not found", status: 404, code: "notFound" },
          { status: 404, headers: { "content-type": "application/problem+json" } },
        ),
  ),
  http.post("*/api/v1/invite-links/token/t0ken/registrations", async ({ request }) => {
    registrations.push(await request.json());
    // The route's own answer: 202, `data: null`, and nothing else.
    return HttpResponse.json({ data: null, meta: { requestId: "r" } }, { status: 202 });
  }),
  http.post("*/api/v1/invite-links/token/t0ken/join", () =>
    HttpResponse.json({
      data: { group: { id: 3, slug: "groen-gade", name: "Grøn Gade" } },
      meta: { requestId: "r" },
    }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  registrations.length = 0;
  linkStatus = 200;
  signedIn = false;
  push.mockClear();
});
afterAll(() => server.close());

let queryClient: QueryClient;
beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

/** Fill the three fields and submit — the whole signup gesture. */
async function fillAndSubmit(first: string, last: string, email: string) {
  await act(async () => {
    fireEvent.change(screen.getByLabelText("Fornavn(e)"), {
      target: { value: first },
    });
    fireEvent.change(screen.getByLabelText("Efternavn(e)"), {
      target: { value: last },
    });
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: "Fortsæt" }));
  });
}

async function renderPage() {
  await act(async () => {
    render(<InviteLinkClient />, { wrapper });
  });
}

describe("den åbne invitationslink-side", () => {
  it("never asks a stranger for a password", async () => {
    /**
     * The pre-hijack guard, pinned as a property of the SCREEN. A password
     * accepted here would be a credential chosen by whoever holds the link,
     * for an account bound to an address they do not own — so they wait for
     * the genuine mail Theta sends the owner, and own the account the moment
     * it is clicked. It is set from that mail instead.
     */
    await renderPage();
    await screen.findByText(/Du er inviteret til Grøn Gade/);

    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByLabelText(/Adgangskode/)).not.toBeInTheDocument();
    // The form still submits — this is not "the form is missing".
    expect(screen.getByRole("button", { name: "Fortsæt" })).toBeInTheDocument();
    expect(screen.getByLabelText("Fornavn(e)")).toBeInTheDocument();
  });

  it("sends a signed-out reader to the inbox, not into the app", async () => {
    await renderPage();

    expect(await screen.findByText(/Du er inviteret til Grøn Gade/)).toBeInTheDocument();

    await fillAndSubmit("Anne Kathrine", "Jensen", "ny@example.com");

    expect(registrations).toHaveLength(1);
    /**
     * THE HALVES GO OVER THE WIRE AS HALVES (OSO-430) — never joined into one
     * string here and split again on the server, which is exactly the guess
     * "Anne Kathrine" defeats.
     */
    expect(registrations[0]).toEqual({
      firstName: "Anne Kathrine",
      lastName: "Jensen",
      email: "ny@example.com",
    });
    expect(await screen.findByText("Tjek din mail")).toBeInTheDocument();

    /**
     * The two assertions that make this test worth having: no session was
     * claimed and no navigation happened. A 202 is not a login.
     */
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByText(/Velkommen/)).not.toBeInTheDocument();
  });

  it("says the same thing about an address that already has an account", async () => {
    server.use(
      http.post("*/api/v1/invite-links/token/t0ken/registrations", () =>
        HttpResponse.json({ data: null, meta: { requestId: "r" } }, { status: 202 }),
      ),
    );
    await renderPage();
    await screen.findByText(/Du er inviteret til Grøn Gade/);

    await fillAndSubmit("Nogen", "Andens", "taget@example.com");

    // Byte for byte the screen the free address gets — the server refused to
    // say which this was, and the page must not guess.
    expect(await screen.findByText("Tjek din mail")).toBeInTheDocument();
    expect(screen.queryByText(/har allerede en konto/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/findes allerede/i)).not.toBeInTheDocument();
  });

  it("offers a signed-in reader one button, and routes into the group", async () => {
    signedIn = true;
    await renderPage();

    expect(await screen.findByText("Bliv medlem af Grøn Gade")).toBeInTheDocument();
    expect(screen.queryByLabelText("E-mail")).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));
    });

    expect(await screen.findByText("Velkommen!")).toBeInTheDocument();
  });

  it("names no group when the link has been revoked", async () => {
    linkStatus = 404;
    await renderPage();

    expect(await screen.findByText("Ugyldigt link")).toBeInTheDocument();
    // Revoking took the group's name away with it.
    expect(screen.queryByText(/Grøn Gade/)).not.toBeInTheDocument();
  });
});
