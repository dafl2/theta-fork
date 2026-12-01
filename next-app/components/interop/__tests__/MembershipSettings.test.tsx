import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MembershipSettings } from "../MembershipSettings";

/**
 * Indstillinger → Medlemskaber (contracts §6): each confirmed membership with
 * its badge, the date, the groups it joined the person to, and "Fjern"; and
 * for each provider not yet confirmed, its own button.
 */
const dn = {
  slug: "dn",
  name: "Danmarks Naturfredningsforening",
  shortName: "DN",
  verifyLabel: "Bekræft DN-medlemskab",
  signupLabel: "Bliv medlem af DN",
};
const other = { slug: "fv", name: "Fugleværnsfonden", shortName: "FV", verifyLabel: "Bekræft FV-medlemskab", signupLabel: null };

let providers: unknown[] = [dn, other];
let mine: unknown[] = [];
let removed: string[] = [];

const server = setupServer(
  http.get("*/api/v1/verification-providers", () =>
    providers.length === 0
      ? HttpResponse.json({ error: { code: "notFound", message: "x", fields: null, retryAfter: null } }, { status: 404 })
      : HttpResponse.json({ data: providers, meta: { requestId: "r" } }),
  ),
  http.get("*/api/v1/me/verifications", () => HttpResponse.json({ data: mine, meta: { requestId: "r" } })),
  http.delete("*/api/v1/me/verifications/:slug", ({ params }) => {
    removed.push(String(params.slug));
    mine = [];
    return new HttpResponse(null, { status: 204 });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

beforeEach(() => {
  providers = [dn, other];
  removed = [];
  mine = [
    {
      provider: { slug: "dn", name: dn.name, shortName: "DN" },
      verifiedAt: "2026-11-20T10:00:00.000Z",
      badge: "Formand · DN Hjørring",
      claims: {},
      groups: [
        { id: 2, slug: "2", name: "DN Hjørring" },
        { id: 1, slug: "1", name: "Danmarks Naturfredningsforening" },
      ],
    },
  ];
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MembershipSettings />
    </QueryClientProvider>,
  );
}

describe("MembershipSettings", () => {
  it("lists a confirmed membership with its badge, date and groups", async () => {
    show();
    expect(await screen.findByRole("heading", { name: "Medlemskaber" })).toBeInTheDocument();
    const item = (await screen.findByText("Danmarks Naturfredningsforening", { selector: "p" })).closest("li")!;
    expect(within(item).getByText("Formand · DN Hjørring")).toBeInTheDocument();
    expect(within(item).getByText("Bekræftet 20. nov. 2026")).toBeInTheDocument();
    expect(within(item).getByText("Medlem af DN Hjørring og Danmarks Naturfredningsforening via medlemskabet")).toBeInTheDocument();
  });

  it("offers each other provider's own button, coming back here", async () => {
    show();
    const link = await screen.findByRole("link", { name: "Bekræft FV-medlemskab" });
    expect(link).toHaveAttribute(
      "href",
      "/api/v1/me/verifications/fv/start?returnTo=%2Findstillinger%2Fverificering",
    );
    expect(screen.queryByRole("link", { name: "Bekræft DN-medlemskab" })).toBeNull();
  });

  it("removes a membership after asking", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Fjern" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Fjern medlemskab af Danmarks Naturfredningsforening?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Fjern" }));
    await waitFor(() => expect(removed).toEqual(["dn"]));
    expect(await screen.findByRole("link", { name: "Bekræft DN-medlemskab" })).toBeInTheDocument();
  });

  it("is not there at all when the instance has no providers", async () => {
    providers = [];
    const { container } = show();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
