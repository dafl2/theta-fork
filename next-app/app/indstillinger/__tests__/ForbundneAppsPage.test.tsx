import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

/**
 * Indstillinger → Forbundne apps (contracts §4): the apps the person let in,
 * what each may see and since when, and "Fjern adgang" behind a confirmation.
 */

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

import ForbundneAppsPage from "../forbundne-apps/page";

const vores = {
  app: {
    slug: "vores-dn",
    name: "Vores DN",
    description: "Lokalafdelingernes arbejdsrum",
    logoUrl: "https://vores.example.test/logo.png",
    disabled: false,
  },
  scopes: ["openid", "profile", "email", "verifications"],
  grantedAt: "2026-10-21T09:30:00.000Z",
};

let consents: unknown[] = [];
let revoked: string[] = [];

const server = setupServer(
  http.get("*/api/v1/me/connected-apps", () => HttpResponse.json({ data: consents, meta: { requestId: "r" } })),
  http.delete("*/api/v1/me/connected-apps/:slug", ({ params, request }) => {
    revoked.push(`${params.slug}:${request.headers.get("x-theta-client") ? "client" : "none"}`);
    consents = [];
    return new HttpResponse(null, { status: 204 });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  consents = [vores];
  revoked = [];
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ForbundneAppsPage />
    </QueryClientProvider>,
  );
}

describe("Forbundne apps", () => {
  it("lists each app with what it may see and since when", async () => {
    show();
    const row = (await screen.findByText("Vores DN", { selector: "p" })).closest("li")!;
    expect(within(row).getByText("Lokalafdelingernes arbejdsrum")).toBeInTheDocument();
    expect(within(row).getByText("Dit navn og profilbillede")).toBeInTheDocument();
    expect(within(row).getByText("Din e-mailadresse")).toBeInTheDocument();
    expect(within(row).getByText("Dine verificeringer")).toBeInTheDocument();
    expect(within(row).getByText("Forbundet 21. okt. 2026")).toBeInTheDocument();
  });

  it("does not list writing, groups or the feed when those scopes were not granted", async () => {
    show();
    const row = (await screen.findByText("Vores DN", { selector: "p" })).closest("li")!;
    expect(within(row).queryByText("Skrive opslag og kommentarer i dit navn")).toBeNull();
    expect(within(row).queryByText("Om du er medlem af de grupper, appen er knyttet til")).toBeNull();
    expect(within(row).queryByText("Vise dig opslag og kommentarer fra de grupper, appen er knyttet til")).toBeNull();
  });

  it("lists the groups, feed and posts scopes when they were granted", async () => {
    consents = [{ ...vores, scopes: [...vores.scopes, "groups", "feed", "posts"] }];
    show();
    const row = (await screen.findByText("Vores DN", { selector: "p" })).closest("li")!;
    expect(within(row).getByText("Om du er medlem af de grupper, appen er knyttet til")).toBeInTheDocument();
    expect(within(row).getByText("Vise dig opslag og kommentarer fra de grupper, appen er knyttet til")).toBeInTheDocument();
    expect(within(row).getByText("Skrive opslag og kommentarer i dit navn")).toBeInTheDocument();
  });

  it("marks an app the operator switched off, and still offers to remove it", async () => {
    consents = [
      vores,
      { ...vores, app: { ...vores.app, slug: "gammel", name: "Gammel app", disabled: true } },
    ];
    show();
    const live = (await screen.findByText("Vores DN", { selector: "p" })).closest("li")!;
    expect(within(live).queryByText("Deaktiveret")).toBeNull();
    const off = screen.getByText("Gammel app", { selector: "p" }).closest("li")!;
    expect(within(off).getByText("Deaktiveret")).toBeInTheDocument();
    expect(within(off).getByRole("button", { name: "Fjern adgang" })).toBeEnabled();
  });

  it("removes an app's access after asking", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Fjern adgang" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Fjern adgangen for Vores DN?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Fjern adgang" }));
    await waitFor(() => expect(revoked).toEqual(["vores-dn:client"]));
    expect(await screen.findByText("Du har ikke forbundet nogen apps endnu.")).toBeInTheDocument();
  });

  it("has a real empty state", async () => {
    consents = [];
    show();
    expect(await screen.findByText("Du har ikke forbundet nogen apps endnu.")).toBeInTheDocument();
    expect(screen.getByText("Når du logger ind i en app med Theta, kommer den til at stå her.")).toBeInTheDocument();
  });
});
