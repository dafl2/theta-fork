import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import InviteLinkClient from "../InviteLinkClient";
import { closeVerificationSheet, verificationSheetView } from "@/lib/verificationSheet";

/**
 * ============================================================================
 * AN OPEN INVITATION LINK, RE-FOLLOWED BY SOMEBODY ALREADY IN — OSO-580
 * ============================================================================
 *
 * A user reported being sent to "Bliv medlem af …" every time she logged in.
 * The chain was working as designed right up to the last link: her way into
 * Theta is the invitation link, arriving signed out is normal (the path is
 * public), the "Log ind" button carries `?redirect=` back here, and login
 * honours it. What was missing is any question about whether she is ALREADY a
 * member — so a member of two months was asked to join, every single login.
 *
 * The join route is idempotent, so she was never stuck; she was asked for
 * something that had already happened.
 */

const nav = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  useParams: () => ({ token: "tok" }),
}));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const meta = { requestId: "req_test" };

/** The public read on the link: name, slug and description, for anyone holding the token. */
function linkRoute(groupDescriptionHtml: string | null = null) {
  return http.get("/api/v1/invite-links/token/:token", () =>
    HttpResponse.json({ data: { groupName: "Cykelklubben", groupSlug: "cykelklubben", groupDescriptionHtml }, meta }),
  );
}

function meRoute(signedIn: boolean) {
  return http.get("/api/v1/me", () =>
    signedIn
      ? HttpResponse.json({ data: { id: 7, name: "Ada" }, meta })
      : HttpResponse.json({ data: null, meta }),
  );
}

/** `GET /groups?member=me` — the viewer's own groups, one full page. */
function myGroupsRoute(slugs: string[]) {
  return http.get("/api/v1/groups", () =>
    HttpResponse.json({
      data: slugs.map((slug, i) => ({ id: i + 1, slug, name: slug })),
      meta: { ...meta, hasMore: false, nextCursor: null },
    }),
  );
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return render(<InviteLinkClient />, { wrapper });
}

describe("the open invitation link", () => {
  it("does not ask a member to join the group again", async () => {
    server.use(linkRoute(), meRoute(true), myGroupsRoute(["cykelklubben", "andet"]));

    renderPage();

    await waitFor(() =>
      expect(screen.getByText("Du er allerede medlem af Cykelklubben")).toBeTruthy(),
    );
    // The prompt, and the button that issues the join, are both gone.
    expect(screen.queryByText("Bliv medlem af Cykelklubben")).toBeNull();
    expect(screen.queryByRole("button", { name: "Bliv medlem" })).toBeNull();
    // …and the way in is offered instead.
    expect(screen.getByRole("link", { name: "Gå til gruppen" }).getAttribute("href")).toBe(
      "/grupper/cykelklubben",
    );
  });

  it("still asks a signed-in NON-member to join", async () => {
    server.use(linkRoute(), meRoute(true), myGroupsRoute(["en-helt-anden-gruppe"]));

    renderPage();

    await waitFor(() =>
      expect(screen.getByText("Bliv medlem af Cykelklubben")).toBeTruthy(),
    );
    expect(screen.queryByText("Du er allerede medlem af Cykelklubben")).toBeNull();
  });

  /**
   * `GET /groups?member=me` is an authenticated read: firing it for a
   * signed-out visitor is a 401 per mount, on a page whose whole audience is
   * people who have never heard of Theta. `onUnhandledRequest: "error"` with no
   * handler registered for it is what makes "it does not ask" an assertion.
   */
  it("does not ask for the viewer's groups when nobody is signed in", async () => {
    server.use(linkRoute(), meRoute(false));

    renderPage();

    await waitFor(() =>
      expect(screen.getByText("Du er inviteret til Cykelklubben")).toBeTruthy(),
    );
  });

  it("shows the group's description under the question, signed in or not (OSO-1233)", async () => {
    server.use(linkRoute("<p>Vi cykler hver søndag.</p>"), meRoute(false));
    renderPage();
    expect(await screen.findByText("Vi cykler hver søndag.")).toBeTruthy();

    server.use(myGroupsRoute([]), meRoute(true));
    cleanup();
    renderPage();
    await waitFor(() => expect(screen.getByText("Bliv medlem af Cykelklubben")).toBeTruthy());
    expect(screen.getByText("Vi cykler hver søndag.")).toBeTruthy();
  });
});

/**
 * D9 REVISED (OSO-1495): a link into a members-only sub-group also joins the
 * parents it requires. The page names them before, and the "you're in" card
 * names every group joined and waits for a click instead of moving on.
 */
describe("a link into a members-only sub-group", () => {
  const horne = { id: 11, slug: "11", name: "Horne Land" };
  const nord = { id: 12, slug: "12", name: "Nordbyen" };
  const subLink = () =>
    http.get("/api/v1/invite-links/token/:token", () =>
      HttpResponse.json({
        data: { groupName: "Strikkeklubben", groupSlug: "13", groupDescriptionHtml: null, alsoJoins: [horne, nord], parentRequired: null },
        meta,
      }),
    );
  const joinRoute = (alsoJoined: (typeof horne)[]) =>
    http.post("/api/v1/invite-links/token/:token/join", () =>
      HttpResponse.json({ data: { group: { id: 13, slug: "13", name: "Strikkeklubben" }, alsoJoined }, meta }),
    );

  it("tells a signed-out holder which parents they also join, above the signup form", async () => {
    server.use(subLink(), meRoute(false));
    renderPage();
    expect(await screen.findByText("Du bliver også medlem af Horne Land og Nordbyen.")).toBeTruthy();
    expect(screen.getByLabelText("E-mail")).toBeTruthy();
    // OSO-1390: how the information is handled, said where the account is made.
    const policy = screen.getByRole("link", { name: "privatlivspolitik" });
    expect(policy.getAttribute("href")).toBe("/privatlivspolitik");
    expect(policy.parentElement!.textContent).toBe("Når du opretter en konto, behandler vi dine oplysninger som beskrevet i vores privatlivspolitik.");
  });

  it("names every group joined and waits for the click into the sub-group", async () => {
    nav.push.mockClear();
    server.use(subLink(), meRoute(true), myGroupsRoute([]), joinRoute([horne, nord]));
    renderPage();
    expect(await screen.findByText("Du bliver også medlem af Horne Land og Nordbyen.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));

    expect(await screen.findByText("Du er nu medlem af Strikkeklubben, Nordbyen og Horne Land.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Gå til Strikkeklubben" }).getAttribute("href")).toBe("/grupper/13");
    await act(() => new Promise((r) => setTimeout(r, 1400)));
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("waits for the click when no parent was joined too (WCAG 2.2.1)", async () => {
    nav.push.mockClear();
    server.use(subLink(), meRoute(true), myGroupsRoute([]), joinRoute([]));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Bliv medlem" }));
    expect((await screen.findByRole("link", { name: "Gå til Strikkeklubben" })).getAttribute("href")).toBe("/grupper/13");
    await act(() => new Promise((r) => setTimeout(r, 1400)));
    expect(nav.push).not.toHaveBeenCalled();
  });

  /**
   * OSO-1577: verification is mandatory and this person is not verified. The
   * server keeps the join (`403 joinHeld`) and runs it once they are; the page
   * says so, and the refusal alone opens the verification sheet.
   */
  it("says a kept join is kept, and opens the verification sheet", async () => {
    server.use(
      linkRoute(),
      meRoute(true),
      myGroupsRoute([]),
      http.post("/api/v1/invite-links/token/:token/join", () =>
        HttpResponse.json(
          { error: { code: "joinHeld", message: "Du bliver medlem, så snart du har verificeret din identitet.", fields: null, retryAfter: null }, meta },
          { status: 403 },
        ),
      ),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Bliv medlem" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Dit ønske om at blive medlem er gemt");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Bliv medlem" })).toBeNull();
    await waitFor(() => expect(verificationSheetView()).toBe("held"));
    closeVerificationSheet();
  });
});
