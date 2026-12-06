import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import ConversationInviteClient from "../ConversationInviteClient";
import { setVerificationRule } from "@/lib/verificationSheet";

/**
 * A group conversation's invitation link — OSO-1713. What a holder of the
 * link may see (D9: the chat's name, who invited, how many), and each reader's
 * way in: sign up, join, already in, kept until verified, full, dead.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ token: "tok" }),
  usePathname: () => "/invitationer/samtale/tok",
}));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => {
  router.push.mockClear();
  router.replace.mockClear();
});
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
  setVerificationRule(null);
});
afterAll(() => server.close());

const meta = { requestId: "req_test" };
const avatar = { small: "", medium: "", large: "" };
const problem = (code: string, status: number) =>
  HttpResponse.json({ error: { code, message: "Nej.", fields: null, retryAfter: null }, meta }, { status });

const LINK = {
  conversationName: "Fredagsholdet" as string | null,
  inviter: { name: "Anna Andersen", avatar },
  participantCount: 4,
  alreadyParticipant: false,
  conversationId: null as number | null,
};

function linkRoute(link: Partial<typeof LINK> | null = {}) {
  return http.get("/api/v1/conversation-invite-links/token/:token", () =>
    link ? HttpResponse.json({ data: { ...LINK, ...link }, meta }) : problem("notFound", 404),
  );
}

function meRoute(signedIn: boolean, verification?: object) {
  return http.get("/api/v1/me", () => HttpResponse.json({ data: signedIn ? { id: 7, name: "Bo", verification } : null, meta }));
}

function joinRoute(answer: () => Response) {
  return http.post("/api/v1/conversation-invite-links/token/:token/join", answer);
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return render(<ConversationInviteClient />, { wrapper });
}

describe("a group conversation's invitation link", () => {
  it("shows a stranger the chat, who invited and how many, and signs them up through the link", async () => {
    let registered: unknown = null;
    server.use(
      linkRoute(),
      meRoute(false),
      http.post("/api/v1/conversation-invite-links/token/:token/registrations", async ({ request }) => {
        registered = await request.json();
        return HttpResponse.json({ data: null, meta }, { status: 202 });
      }),
    );
    renderPage();

    expect(await screen.findByRole("heading", { name: "Anna Andersen har inviteret dig til gruppesamtalen Fredagsholdet" })).toBeTruthy();
    expect(screen.getByText("4 personer er med i samtalen.")).toBeTruthy();
    // Someone with an account logs in and comes back here.
    expect(screen.getByRole("link", { name: "Log ind" }).getAttribute("href")).toBe(
      "/login/log-ind?redirect=%2Finvitationer%2Fsamtale%2Ftok",
    );
    expect(screen.queryByRole("button", { name: "Gå med i samtalen" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Fornavn(e)"), { target: { value: " Bo " } });
    fireEvent.change(screen.getByLabelText("Efternavn(e)"), { target: { value: "Bendtsen" } });
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "bo@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Fortsæt" }));

    expect(await screen.findByRole("heading", { name: "Tjek din mail" })).toBeTruthy();
    expect(screen.getByText(/Vi har sendt en e-mail til bo@example.org/)).toBeTruthy();
    expect(registered).toEqual({ firstName: "Bo", lastName: "Bendtsen", email: "bo@example.org" });
  });

  it("calls an unnamed chat a group conversation", async () => {
    server.use(linkRoute({ conversationName: null, participantCount: 1 }), meRoute(false));
    renderPage();
    expect(await screen.findByRole("heading", { name: "Anna Andersen har inviteret dig til en gruppesamtale" })).toBeTruthy();
    expect(screen.getByText("1 person er med i samtalen.")).toBeTruthy();
  });

  it("seats somebody signed in and goes into the chat", async () => {
    server.use(linkRoute(), meRoute(true), joinRoute(() => HttpResponse.json({ data: { conversationId: 45 }, meta })));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Gå med i samtalen" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/beskeder/45"));
    // No signup form for somebody with an account.
    expect(screen.queryByLabelText("E-mail")).toBeNull();
  });

  it("sends somebody already in the chat straight to it", async () => {
    server.use(linkRoute({ alreadyParticipant: true, conversationId: 45 }), meRoute(true));
    renderPage();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/beskeder/45"));
    expect(screen.queryByRole("button", { name: "Gå med i samtalen" })).toBeNull();
  });

  it("says the seat is kept for somebody not verified, with MitID back to this page", async () => {
    server.use(linkRoute(), meRoute(true), joinRoute(() => problem("joinHeld", 403)));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Gå med i samtalen" }));
    expect(await screen.findByText("Din plads i samtalen er gemt")).toBeTruthy();
    expect(screen.getByText("Du kommer med i samtalen, så snart du er verificeret med MitID.")).toBeTruthy();
    const mitid = screen.getAllByRole("link").find((a) => a.getAttribute("href")?.startsWith("/verificer"));
    expect(mitid?.getAttribute("href")).toBe("/verificer?return=%2Finvitationer%2Fsamtale%2Ftok");
    expect(screen.queryByRole("button", { name: "Gå med i samtalen" })).toBeNull();
    expect(router.push).not.toHaveBeenCalled();
  });

  /** `GET /me/verification`, holding these seats. */
  const verificationRoute = (chats: { id: number; name: string | null }[]) =>
    http.get("/api/v1/me/verification", () =>
      HttpResponse.json({
        data: {
          isVerified: false,
          heldJoins: [],
          heldGroupCreations: [],
          heldConversationJoins: chats.map((conversation) => ({ conversation, createdAt: "2026-12-06T10:00:00Z" })),
        },
        meta,
      }),
    );
  const UNVERIFIED = { isVerified: false, method: null, requiredFrom: "2026-01-01", enforced: true } as const;

  it("still says the seat is kept after a reload, instead of offering the join again", async () => {
    server.use(linkRoute(), meRoute(true, UNVERIFIED), joinRoute(() => problem("joinHeld", 403)), verificationRoute([{ id: 45, name: "Fredagsholdet" }]));
    const first = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Gå med i samtalen" }));
    expect(await screen.findByText("Din plads i samtalen er gemt")).toBeTruthy();
    first.unmount();

    // The reload: nothing in memory, the link's read says nothing about the reader.
    renderPage();
    expect(await screen.findByText("Din plads i samtalen er gemt")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Gå med i samtalen" })).toBeNull();
  });

  it("offers the join again once the kept seat was taken back", async () => {
    server.use(linkRoute(), meRoute(true, UNVERIFIED), joinRoute(() => problem("joinHeld", 403)), verificationRoute([]));
    const first = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Gå med i samtalen" }));
    await screen.findByText("Din plads i samtalen er gemt");
    first.unmount();

    renderPage();
    expect(await screen.findByRole("button", { name: "Gå med i samtalen" })).toBeTruthy();
    expect(screen.queryByText("Din plads i samtalen er gemt")).toBeNull();
  });

  it("does not say a mail was sent when the link died before the form was sent", async () => {
    server.use(
      linkRoute(),
      meRoute(false),
      http.post("/api/v1/conversation-invite-links/token/:token/registrations", () => problem("notFound", 404)),
    );
    renderPage();
    fireEvent.change(await screen.findByLabelText("Fornavn(e)"), { target: { value: "Bo" } });
    fireEvent.change(screen.getByLabelText("Efternavn(e)"), { target: { value: "Bendtsen" } });
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "bo@example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "Fortsæt" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Linket virker ikke længere.");
    expect(screen.queryByText("Tjek din mail")).toBeNull();
  });

  it("says a full conversation is full, and stays", async () => {
    server.use(linkRoute(), meRoute(true), joinRoute(() => problem("validationFailed", 422)));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Gå med i samtalen" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Samtalen er fuld, så du kan ikke komme med lige nu. Skriv til den, der inviterede dig.",
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("shows the dead-link page when the join is refused as one, naming nobody", async () => {
    server.use(linkRoute(), meRoute(true), joinRoute(() => problem("notFound", 404)));
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Gå med i samtalen" }));
    expect(await screen.findByRole("heading", { name: "Ugyldigt link" })).toBeTruthy();
    expect(screen.queryByText(/Anna|Fredagsholdet/)).toBeNull();
  });

  it("says a dead link no longer works, naming nothing", async () => {
    server.use(linkRoute(null), meRoute(false));
    renderPage();

    expect(await screen.findByRole("heading", { name: "Ugyldigt link" })).toBeTruthy();
    expect(screen.getByText("Linket virker ikke længere. Spørg den, der sendte det til dig, om et nyt.")).toBeTruthy();
    expect(screen.queryByLabelText("E-mail")).toBeNull();
  });
});
