import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { VerificationReturnNotice } from "../VerificationReturnNotice";

/**
 * Back from the provider (contracts §6): `?verificeret=<slug>` and, when the
 * rules joined any, `&meldtInd=<group ids>`. The names come from the server
 * (`GET /me/verifications`), never from the URL — the ids only pick which.
 */
const server = setupServer(
  http.get("*/api/v1/me/verifications", () =>
    HttpResponse.json({
      data: [
        {
          provider: { slug: "dn", name: "Danmarks Naturfredningsforening", shortName: "DN" },
          verifiedAt: "2026-11-20T10:00:00.000Z",
          badge: "DN-medlem",
          claims: {},
          groups: [
            { id: 1, slug: "1", name: "Danmarks Naturfredningsforening" },
            { id: 2, slug: "2", name: "DN Hjørring" },
            { id: 3, slug: "3", name: "DN Aarhus" },
          ],
        },
      ],
      meta: { requestId: "r" },
    }),
  ),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

function show(search: string) {
  window.history.replaceState(null, "", `/grupper/2${search}`);
  return render(
    <QueryClientProvider client={client}>
      <VerificationReturnNotice />
    </QueryClientProvider>,
  );
}

describe("VerificationReturnNotice", () => {
  it("says who the person is now verified as, and which groups they joined", async () => {
    show("?verificeret=dn&meldtInd=2,1");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Du er nu verificeret som DN-medlem og meldt ind i DN Hjørring og Danmarks Naturfredningsforening",
    );
    // The parameters are spent: a reload does not say it again.
    expect(window.location.search).toBe("");
  });

  it("says only the verification when nothing was joined", async () => {
    show("?verificeret=dn");
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Du er nu verificeret som DN-medlem");
    expect(status).not.toHaveTextContent("meldt ind");
  });

  it("explains a failure", async () => {
    show("?verificeringsfejl=optaget");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Medlemskabet er allerede knyttet til en anden Theta-konto.",
    );
  });

  it("is nothing on an ordinary visit", () => {
    const { container } = show("");
    expect(container).toBeEmptyDOMElement();
  });
});
