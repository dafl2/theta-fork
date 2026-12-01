import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  vi,
} from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { meKey } from "@/lib/hooks/useCurrentUser";
import FinishSignupPage from "../page";

/**
 * THE HEADER STILL SAID "LOG IND" AFTER AN OPEN-LINK SIGNUP. Activation signs
 * the account in, but the `GET /me` the header reads was cached from before,
 * signed out — the feed below it was right and the header was not.
 */

const routerReplace = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace }),
  useParams: () => ({ token: "tok" }),
  useSearchParams: () => new URLSearchParams(search),
}));

const statusIs = (status: string) =>
  http.post("/api/v1/registrations/activation-status", () =>
    HttpResponse.json({ data: { status }, meta: { requestId: "req_test" } }),
  );
const refusal = (code: string, status: number) =>
  HttpResponse.json(
    { error: { code, message: "Afvist.", fields: null, retryAfter: null }, meta: { requestId: "req_test" } },
    { status },
  );

// The page asks about its link first (OSO-1237); a live one unless a test says otherwise.
const server = setupServer(
  statusIs("usable"),
  http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta: { requestId: "req_test" } })),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe("choosing a password on the signup link", () => {
  it("reads /me again before landing on the feed", async () => {
    const meta = { requestId: "req_test" };
    let signedIn = false;
    server.use(
      http.get("/api/v1/me", () =>
        HttpResponse.json({
          data: signedIn
            ? {
                id: 7,
                name: "Ada",
                badges: {
                  unreadNotificationCount: 0,
                  unreadConversationCount: 0,
                },
              }
            : null,
          meta,
        }),
      ),
      http.post("/api/v1/registrations/activate", () => {
        signedIn = true;
        return HttpResponse.json({ data: { user: { id: 7 } }, meta });
      }),
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    qc.setQueryData(meKey, null);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    render(<FinishSignupPage />, { wrapper });

    fireEvent.change(
      await screen.findByLabelText("Adgangskode (mindst 10 tegn)"),
      {
        target: { value: "hemmelig-kode" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));

    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith("/feed"));
    expect(qc.getQueryData(meKey)).toMatchObject({ id: 7 });
  });

  /**
   * A Messenger invitation's mail (OSO-1016) comes back to its claim page —
   * through the sign-in's own guard, so `?next=` cannot leave the site.
   */
  it.each([
    ["/invitationer/messenger/abc", "/invitationer/messenger/abc"],
    ["//evil.example/x", "/feed"],
  ])("goes on to ?next=%s", async (next, landing) => {
    routerReplace.mockClear();
    search = `next=${encodeURIComponent(next)}`;
    const meta = { requestId: "req_test" };
    server.use(
      http.get("/api/v1/me", () => HttpResponse.json({ data: null, meta })),
      http.post("/api/v1/registrations/activate", () => HttpResponse.json({ data: { user: { id: 7 } }, meta })),
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<FinishSignupPage />, {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    fireEvent.change(await screen.findByLabelText("Adgangskode (mindst 10 tegn)"), { target: { value: "hemmelig-kode" } });
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));
    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith(landing));
    search = "";
  });

  /**
   * A REFUSED LINK USED TO LAND ON THE FEED, signed out (OSO-992): the raw `http.POST`
   * it used returns a `410` instead of throwing it, so the page went on as if the
   * account were active (stage, 2026-10-10). It must stay and say so.
   */
  it("stays on the page and says so when the link is refused", async () => {
    routerReplace.mockClear();
    server.use(
      http.post("/api/v1/registrations/activate", () =>
        HttpResponse.json(
          {
            error: { code: "gone", message: "Aktiveringslinket er ugyldigt eller udløbet.", fields: null, retryAfter: null },
            meta: { requestId: "req_test" },
          },
          { status: 410 },
        ),
      ),
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(<FinishSignupPage />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });

    fireEvent.change(
      await screen.findByLabelText("Adgangskode (mindst 10 tegn)"),
      { target: { value: "hemmelig-kode" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));

    expect(await screen.findByText(/Linket er udløbet eller allerede brugt/)).toBeInTheDocument();
    // A spent link is often an account that is already active.
    expect(screen.getByRole("link", { name: "Log ind" }).getAttribute("href")).toBe("/login");
    expect(routerReplace).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Bliv medlem" })).toBeEnabled();
  });

  it("shows the server's own reason for a refused password, not the envelope's", async () => {
    routerReplace.mockClear();
    server.use(
      http.post("/api/v1/registrations/activate", () =>
        HttpResponse.json(
          {
            error: {
              code: "validationFailed",
              message: "Ugyldige felter.",
              fields: [{ path: "password", code: "tooBig", message: "Adgangskoden må højst være 200 tegn." }],
              retryAfter: null,
            },
            meta: { requestId: "req_test" },
          },
          { status: 422 },
        ),
      ),
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(<FinishSignupPage />, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      ),
    });

    fireEvent.change(
      await screen.findByLabelText("Adgangskode (mindst 10 tegn)"),
      { target: { value: "hemmelig-kode" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));

    expect(await screen.findByText("Adgangskoden må højst være 200 tegn.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Log ind" })).toBeNull();
    expect(routerReplace).not.toHaveBeenCalled();
  });
});

/**
 * THE LINK IS ASKED ABOUT ON ARRIVAL (OSO-1237). An expired link used to show
 * the password form and refuse only on submit, and the inactive account was
 * stranded: no sign-in, no password reset. Now each state says what it is
 * before anybody types anything.
 */
describe("the link's state, on arrival", () => {
  const renderPage = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<FinishSignupPage />, {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
  };

  it("expired: says so and mails a new link to the old address at one press", async () => {
    let sentFor: unknown = null;
    server.use(
      statusIs("expired"),
      http.post("/api/v1/registrations/activation-resend", async ({ request }) => {
        sentFor = await request.json();
        return HttpResponse.json({ data: null, meta: { requestId: "req_test" } }, { status: 202 });
      }),
    );
    renderPage();

    expect(await screen.findByRole("heading", { name: "Linket er udløbet" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Adgangskode (mindst 10 tegn)")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send et nyt link" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Vi har sendt et nyt link");
    // The token only: the server knows where the old link went.
    expect(sentFor).toEqual({ token: "tok" });
  });

  it("expired: a refused resend because of the rate limit says so and keeps the button", async () => {
    server.use(
      statusIs("expired"),
      http.post("/api/v1/registrations/activation-resend", () => refusal("rateLimited", 429)),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Send et nyt link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("For mange forsøg");
    expect(screen.getByRole("button", { name: "Send et nyt link" })).toBeEnabled();
  });

  it("spent: you already have an account, with the way to sign in", async () => {
    server.use(statusIs("spent"));
    renderPage();

    expect(await screen.findByRole("heading", { name: "Du har allerede en konto" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log ind" }).getAttribute("href")).toBe("/login");
    expect(screen.queryByLabelText("Adgangskode (mindst 10 tegn)")).toBeNull();
  });

  it("unknown: the link is gone, with the way to sign in", async () => {
    server.use(http.post("/api/v1/registrations/activation-status", () => refusal("gone", 410)));
    renderPage();

    expect(await screen.findByRole("heading", { name: "Linket er udløbet eller allerede brugt" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log ind" }).getAttribute("href")).toBe("/login");
    // A link purged 30 days on may belong to an account never activated, which
    // sign-in refuses: the way back in through the invitation stays on the page.
    expect(screen.getByText(/opret den igen via invitationslinket/)).toBeInTheDocument();
  });

  it("a check that fails for any other reason leaves the form, not a dead end", async () => {
    server.use(http.post("/api/v1/registrations/activation-status", () => refusal("internal", 500)));
    renderPage();

    expect(await screen.findByLabelText("Adgangskode (mindst 10 tegn)")).toBeInTheDocument();
  });

  it("signing in instead goes on to ?next", async () => {
    search = `next=${encodeURIComponent("/invitationer/messenger/abc")}`;
    server.use(statusIs("spent"));
    renderPage();

    const login = await screen.findByRole("link", { name: "Log ind" });
    expect(login.getAttribute("href")).toBe("/login?redirect=%2Finvitationer%2Fmessenger%2Fabc");
    search = "";
  });

  it("expired: a refused resend whose re-check fails leaves the button usable, not stuck", async () => {
    let checks = 0;
    server.use(
      http.post("/api/v1/registrations/activation-status", () =>
        ++checks === 1
          ? HttpResponse.json({ data: { status: "expired" }, meta: { requestId: "req_test" } })
          : refusal("internal", 500),
      ),
      http.post("/api/v1/registrations/activation-resend", () => refusal("gone", 410)),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Send et nyt link" }));
    await waitFor(() => expect(checks).toBe(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send et nyt link" })).toBeEnabled());
  });

  it("moves focus to the new view's heading when the form turns into another view", async () => {
    let checks = 0;
    server.use(
      http.post("/api/v1/registrations/activation-status", () =>
        HttpResponse.json({ data: { status: ++checks === 1 ? "usable" : "expired" }, meta: { requestId: "req_test" } }),
      ),
      http.post("/api/v1/registrations/activate", () => refusal("gone", 410)),
      http.post("/api/v1/registrations/activation-resend", () =>
        HttpResponse.json({ data: null, meta: { requestId: "req_test" } }, { status: 202 }),
      ),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText("Adgangskode (mindst 10 tegn)"), {
      target: { value: "hemmelig-kode" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));
    const expired = await screen.findByRole("heading", { name: "Linket er udløbet" });
    await waitFor(() => expect(expired).toHaveFocus());

    fireEvent.click(screen.getByRole("button", { name: "Send et nyt link" }));
    const sent = await screen.findByRole("heading", { name: "Tjek din mail" });
    await waitFor(() => expect(sent).toHaveFocus());
  });

  it("expired: the resend carries ?next, so the new link lands where the old one did", async () => {
    search = `next=${encodeURIComponent("/invitationer/messenger/abc")}`;
    let sentFor: unknown = null;
    server.use(
      statusIs("expired"),
      http.post("/api/v1/registrations/activation-resend", async ({ request }) => {
        sentFor = await request.json();
        return HttpResponse.json({ data: null, meta: { requestId: "req_test" } }, { status: 202 });
      }),
    );
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Send et nyt link" }));
    await screen.findByRole("status");
    expect(sentFor).toEqual({ token: "tok", next: "/invitationer/messenger/abc" });
    search = "";
  });

  it("spent, already signed in: goes on, rather than to a login form", async () => {
    search = `next=${encodeURIComponent("/grupper/haven")}`;
    server.use(
      statusIs("spent"),
      http.get("/api/v1/me", () =>
        HttpResponse.json({
          data: { id: 7, name: "Ada", badges: { unreadNotificationCount: 0, unreadConversationCount: 0 } },
          meta: { requestId: "req_test" },
        }),
      ),
    );
    renderPage();

    const go = await screen.findByRole("link", { name: "Fortsæt" });
    expect(go.getAttribute("href")).toBe("/grupper/haven");
    expect(screen.queryByRole("link", { name: "Log ind" })).toBeNull();
    search = "";
  });

  it("expired: a failed resend puts focus back on the button", async () => {
    server.use(
      statusIs("expired"),
      http.post("/api/v1/registrations/activation-resend", () => refusal("rateLimited", 429)),
    );
    renderPage();

    const button = await screen.findByRole("button", { name: "Send et nyt link" });
    fireEvent.click(button);
    await screen.findByRole("alert");
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("a refused submit waits for the re-check instead of flashing the old refusal", async () => {
    let checks = 0;
    let answer: (() => void) | null = null;
    server.use(
      http.post("/api/v1/registrations/activation-status", async () => {
        if (++checks > 1) await new Promise<void>((resolve) => (answer = resolve));
        return HttpResponse.json({ data: { status: checks === 1 ? "usable" : "expired" }, meta: { requestId: "req_test" } });
      }),
      http.post("/api/v1/registrations/activate", () => refusal("gone", 410)),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText("Adgangskode (mindst 10 tegn)"), {
      target: { value: "hemmelig-kode" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bliv medlem" }));
    await waitFor(() => expect(answer).not.toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Et øjeblik..." })).toBeDisabled();

    answer!();
    expect(await screen.findByRole("heading", { name: "Linket er udløbet" })).toBeInTheDocument();
  });
});
