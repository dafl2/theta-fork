import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

/**
 * FANER WITH THE REAL SAVES (OSO-1420): the group document and `PATCH
 * /groups/{ref}` over the wire, each PATCH held until the test answers it, so
 * what the page shows while several changes are out can be looked at.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupChat", () => ({
  useGroupChat: () => ({ data: undefined, isLoading: false }),
  useCreateGroupChat: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));
vi.mock("@/components/GroupAdminFrame", () => ({ AdminCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import { TabsBody } from "../TabsBody";
import { useUpdateGroup } from "@/lib/hooks/useGroups";

let stored: Record<string, unknown> | undefined;
const sent: unknown[] = [];
/** The held PATCHes' answers, oldest first: true answers it, false refuses it. */
const held: ((ok: boolean) => void)[] = [];

const server = setupServer(
  http.get("*/api/v1/groups/haven", () => HttpResponse.json({ data: stored, meta: { requestId: "r" } })),
  http.patch("*/api/v1/groups/haven", async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    sent.push(body);
    const ok = await new Promise<boolean>((resolve) => held.push(resolve));
    if (!ok) {
      return HttpResponse.json(
        { error: { code: "validationFailed", message: "Nej." }, meta: { requestId: "r" } },
        { status: 422 },
      );
    }
    stored = { ...stored!, ...body };
    return HttpResponse.json({ data: stored, meta: { requestId: "r" } });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  stored = undefined;
  sent.length = 0;
  held.length = 0;
});
afterAll(() => server.close());

function freshGroup() {
  stored = {
    id: 1,
    slug: "haven",
    name: "Haven",
    depth: 1,
    subGroupCount: 0,
    can: { administer: true, createSubGroup: true, readContent: true },
    viewerMembership: { status: "active", role: "admin" },
    hiddenTabs: [],
    customEmojisEnabled: true,
    customEmojisWhoCanAdd: "admins_only",
  };
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

/** A save made elsewhere (before the page, or on another page), refused. */
async function failedSave(client: QueryClient, body: Record<string, unknown>) {
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const other = renderHook(() => useUpdateGroup("haven"), { wrapper });
  act(() => other.result.current.mutate(body));
  await answer(held.length + 1, false);
  await waitFor(() => expect(other.result.current.isError).toBe(true));
}

async function renderPage(client = newClient()) {
  if (!stored) freshGroup();
  render(
    <QueryClientProvider client={client}>
      <TabsBody slug="haven" />
    </QueryClientProvider>,
  );
  await screen.findByText("Dokumenter");
}

const switchOf = (label: string) => within(screen.getByText(label).closest("div")!.parentElement!).getByRole("switch");

/** Answers the PATCH that is out once it has been sent. */
async function answer(n: number, ok = true) {
  await waitFor(() => expect(held.length).toBeGreaterThanOrEqual(n));
  await act(async () => held[n - 1]!(ok));
}

describe("Faner while changes are on their way (OSO-1420)", () => {
  it("keeps every change shown, and builds a later tab on the earlier ones", async () => {
    await renderPage();

    fireEvent.click(switchOf("Galleri"));
    fireEvent.click(switchOf("Emojis"));
    // Neither has been answered; both show as made.
    await waitFor(() => expect(switchOf("Emojis")).not.toBeChecked());
    expect(switchOf("Galleri")).not.toBeChecked();

    fireEvent.click(switchOf("Dokumenter"));
    await waitFor(() => expect(switchOf("Dokumenter")).not.toBeChecked());
    expect(switchOf("Galleri")).not.toBeChecked();
    expect(switchOf("Emojis")).not.toBeChecked();

    await answer(1);
    await answer(2);
    await answer(3);
    expect(sent).toEqual([
      { hiddenTabs: ["medier"] },
      { customEmojisEnabled: false },
      { hiddenTabs: ["medier", "dokumenter"] },
    ]);
    await waitFor(() => expect(switchOf("Dokumenter")).not.toBeChecked());
    expect(switchOf("Galleri")).not.toBeChecked();
    expect(switchOf("Emojis")).not.toBeChecked();
  });

  it("says a change was not saved, though a later one was", async () => {
    await renderPage();

    fireEvent.click(switchOf("Galleri"));
    fireEvent.click(switchOf("Emojis"));
    await answer(1, false);
    await answer(2);

    expect(await screen.findByRole("alert")).toHaveTextContent("Indstillingen kunne ikke gemmes. Prøv igen.");
    // What failed went back; what saved stayed.
    expect(switchOf("Galleri")).toBeChecked();
    expect(switchOf("Emojis")).not.toBeChecked();
  });

  it("says nothing of a save that failed before the page was opened", async () => {
    freshGroup();
    const client = newClient();
    await failedSave(client, { hiddenTabs: ["medier"] });
    await renderPage(client);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says nothing of another page's failed save of the group", async () => {
    freshGroup();
    const client = newClient();
    await renderPage(client);
    await failedSave(client, { name: "Haven 2" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
