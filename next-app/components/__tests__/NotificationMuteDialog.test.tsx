import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NotificationMuteDialog } from "../NotificationMuteDialog";

/**
 * OSO-1640, with the real query and the app's 60 s `staleTime`: every
 * opening draws this opening's answer, never a cached one, and never spins.
 */
const options = {
  category: { key: "reactions", push: true, inApp: true, email: false },
  post: null,
  event: null,
  group: null,
};
let gets = 0;
let fail = false;
const server = setupServer(
  http.get("/api/v1/notifications/:id/mute-options", () => {
    gets += 1;
    return fail
      ? HttpResponse.json({ error: { code: "notFound", message: "Ikke fundet" }, meta: { requestId: "r" } }, { status: 404 })
      : HttpResponse.json({ data: options, meta: { requestId: "r" } });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  gets = 0;
  fail = false;
});
afterAll(() => server.close());

function client() {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
}
const open = (qc: QueryClient) =>
  render(
    <QueryClientProvider client={qc}>
      <NotificationMuteDialog notificationId={7} onClose={() => {}} />
    </QueryClientProvider>,
  );

describe("NotificationMuteDialog's options", () => {
  it("asks again when it opens again within the minute, and shows the form", async () => {
    const qc = client();
    const first = open(qc);
    expect(await screen.findByRole("checkbox", { name: "Reaktioner (alle steder)" })).toBeInTheDocument();
    first.unmount();

    open(qc);
    expect(await screen.findByRole("checkbox", { name: "Reaktioner (alle steder)" })).toBeInTheDocument();
    expect(gets).toBe(2);
  });

  it("says it could not load, rather than the old answer, when this opening's ask fails", async () => {
    const qc = client();
    const first = open(qc);
    await screen.findByRole("checkbox", { name: "Reaktioner (alle steder)" });
    first.unmount();

    fail = true;
    open(qc);
    expect(await screen.findByRole("alert")).toHaveTextContent("Indstillingerne kunne ikke hentes.");
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
