import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/i18n/client";
import AdminExperimentsPage from "../page";

/**
 * The "Eksperimenter pr. person" card on /admin/experiments (OSO-856): find a person by
 * email or id, then grant or revoke each experiment. The hooks and the client
 * are real; only the network is stubbed.
 */

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  meKey: ["v1", "me"],
  useMe: () => ({ data: { id: 1, name: "Ida", can: { administerSite: true } }, isLoading: false }),
}));

const meta = { requestId: "req_test" };
const puts: { id: string; feature: string; enabled: boolean }[] = [];
let granted = false;
let canInvite = true;
const canInvitePuts: boolean[] = [];
let reviewAccount = false;
const reviewAccountPuts: boolean[] = [];
let dmStrangersRevoked = false;
const revokedPuts: boolean[] = [];

const server = setupServer(
  http.get("*/api/v1/admin/users/lookup", ({ request }) => {
    const q = new URL(request.url).searchParams.get("q");
    if (q === "boom@example.com") {
      return HttpResponse.json(
        // A refusal rather than a 500, which the hook would retry with backoff.
        { error: { code: "forbidden", message: "Nej.", fields: null, retryAfter: null }, meta },
        { status: 403 },
      );
    }
    if (q !== "anna@example.com" && q !== "42") {
      return HttpResponse.json(
        { error: { code: "notFound", message: "Findes ikke.", fields: null, retryAfter: null }, meta },
        { status: 404 },
      );
    }
    return HttpResponse.json({
      data: {
        id: 42,
        name: "Anna Holm",
        email: "anna@example.com",
        canInvite,
        reviewAccount,
        dmStrangersRevoked,
        invitedBy: { id: 7, name: "Mette Hansen", avatar: { small: "", medium: "", large: "" }, isBot: false },
        invitedCount: 3,
      },
      meta,
    });
  }),
  http.put("*/api/v1/admin/users/42/can-invite", async ({ request }) => {
    canInvite = ((await request.json()) as { enabled: boolean }).enabled;
    canInvitePuts.push(canInvite);
    return HttpResponse.json({ data: { id: 42, name: "Anna Holm", email: "anna@example.com", canInvite, reviewAccount, dmStrangersRevoked, invitedBy: null, invitedCount: 3 }, meta });
  }),
  http.put("*/api/v1/admin/users/42/review-account", async ({ request }) => {
    reviewAccount = ((await request.json()) as { enabled: boolean }).enabled;
    reviewAccountPuts.push(reviewAccount);
    if (reviewAccount) canInvite = false;
    return HttpResponse.json({ data: { id: 42, name: "Anna Holm", email: "anna@example.com", canInvite, reviewAccount, dmStrangersRevoked, invitedBy: null, invitedCount: 3 }, meta });
  }),
  http.put("*/api/v1/admin/users/42/dm-strangers-revoked", async ({ request }) => {
    dmStrangersRevoked = ((await request.json()) as { revoked: boolean }).revoked;
    revokedPuts.push(dmStrangersRevoked);
    return HttpResponse.json({ data: { id: 42, name: "Anna Holm", email: "anna@example.com", canInvite, reviewAccount, dmStrangersRevoked, invitedBy: null, invitedCount: 3 }, meta });
  }),
  http.get("*/api/v1/admin/users/42/features", () =>
    HttpResponse.json({ data: { features: [{ feature: "news", enabled: granted }] }, meta }),
  ),
  http.put("*/api/v1/admin/users/:id/features/:feature", async ({ params, request }) => {
    const { enabled } = (await request.json()) as { enabled: boolean };
    puts.push({ id: String(params.id), feature: String(params.feature), enabled });
    granted = enabled;
    return HttpResponse.json({ data: { features: [{ feature: "news", enabled }] }, meta });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  cleanup();
  puts.length = 0;
  granted = false;
  canInvite = true;
  canInvitePuts.length = 0;
  reviewAccount = false;
  reviewAccountPuts.length = 0;
  dmStrangersRevoked = false;
  revokedPuts.length = 0;
});
afterAll(() => server.close());

let qc: QueryClient;

function renderAdmin(locale?: "en") {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      {locale ? (
        <LocaleProvider locale="en" enabled>
          <AdminExperimentsPage />
        </LocaleProvider>
      ) : (
        <AdminExperimentsPage />
      )}
    </QueryClientProvider>,
  );
}

function lookUp(label: RegExp, value: string, button: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const form = screen.getByLabelText(label).closest("form")!;
  fireEvent.click(Array.from(form.querySelectorAll("button")).find((b) => b.textContent === button)!);
}

describe("/admin — experiments per person", () => {
  it("looks a person up by email and grants, then revokes, the news experiment", async () => {
    renderAdmin();
    lookUp(/Person \(e-mail eller id\)/, "anna@example.com", "Slå op");

    expect(await screen.findByText("Anna Holm")).toBeInTheDocument();
    expect(screen.getByText("Nyheder-fanen")).toBeInTheDocument();

    const invalidate = vi.spyOn(qc, "invalidateQueries");
    fireEvent.click(screen.getByRole("button", { name: "Giv adgang" }));
    expect(await screen.findByRole("button", { name: "Fjern adgang" })).toBeInTheDocument();
    // So an admin granting themselves sees the settings nav change at once.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["v1", "me"] });

    fireEvent.click(screen.getByRole("button", { name: "Fjern adgang" }));
    expect(await screen.findByRole("button", { name: "Giv adgang" })).toBeInTheDocument();

    expect(puts).toEqual([
      { id: "42", feature: "news", enabled: true },
      { id: "42", feature: "news", enabled: false },
    ]);
  });

  it("shows who invited them and how many they invited, and switches 'Kan invitere' off (OSO-454)", async () => {
    renderAdmin();
    lookUp(/Person \(e-mail eller id\)/, "anna@example.com", "Slå op");

    expect(await screen.findByText("Inviteret af Mette Hansen · Har inviteret 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Kan invitere: Slå fra" }));
    expect(await screen.findByRole("button", { name: "Kan invitere: Slå til" })).toBeInTheDocument();
    expect(canInvitePuts).toEqual([false]);
  });

  it("makes them the app review account, which turns 'Kan invitere' off with it", async () => {
    renderAdmin();
    lookUp(/Person \(e-mail eller id\)/, "anna@example.com", "Slå op");

    fireEvent.click(await screen.findByRole("button", { name: "App-review-konto: Slå til" }));
    expect(await screen.findByRole("button", { name: "App-review-konto: Slå fra" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kan invitere: Slå til" })).toBeDisabled();
    expect(reviewAccountPuts).toEqual([true]);
  });

  it("says so when nobody matches", async () => {
    renderAdmin();
    lookUp(/Person \(e-mail eller id\)/, "ingen@example.com", "Slå op");

    expect(await screen.findByText("Ingen person med den e-mail eller det id.")).toBeInTheDocument();
    expect(screen.queryByText("Nyheder-fanen")).toBeNull();
  });

  it("does not call any other failure 'nobody by that email'", async () => {
    renderAdmin();
    lookUp(/Person \(e-mail eller id\)/, "boom@example.com", "Slå op");

    expect(await screen.findByText("Noget gik galt")).toBeInTheDocument();
    expect(screen.queryByText("Ingen person med den e-mail eller det id.")).toBeNull();
  });

  it("renders in English", async () => {
    renderAdmin("en");
    expect(screen.getByText("People")).toBeInTheDocument();
    lookUp(/Person \(email or id\)/, "42", "Look up");

    expect(await screen.findByText("The News tab")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Give access" })).toBeInTheDocument();
  });

  it("switches 'Må ikke skrive til fremmede' on and off on the person card (OSO-1341)", async () => {
    renderAdmin();
    lookUp(/Person \(e-mail eller id\)/, "anna@example.com", "Slå op");
    expect(await screen.findByText("Må ikke skrive til fremmede")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Må ikke skrive til fremmede: Slå til" }));
    expect(await screen.findByRole("button", { name: "Må ikke skrive til fremmede: Slå fra" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Må ikke skrive til fremmede: Slå fra" }));
    expect(await screen.findByRole("button", { name: "Må ikke skrive til fremmede: Slå til" })).toBeInTheDocument();
    expect(revokedPuts).toEqual([true, false]);
  });
});
