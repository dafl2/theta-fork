import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import type { Conversation, UserSummary } from "@/lib/api/messages";
import { conversationKey } from "@/lib/hooks/useConversation";
import { ConversationInviteDialog } from "../ConversationInviteDialog";
import { ConversationDetailsContent } from "../ConversationDetails";

/**
 * OSO-1713: a group conversation's invitation link in its dialog, and
 * "Fjern fra samtalen" in the details, both behind the server's `can` flags.
 */

// The QR dialog is loaded when asked for; here it is there at once.
vi.mock("next/dynamic", () => ({
  default: () =>
    function Qr({ url, name }: { url: string; name: string }) {
      return <div data-testid="qr" data-url={url} data-name={name} />;
    },
}));

const copyToClipboard = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>(async () => true));
vi.mock("@/lib/clipboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/clipboard")>()),
  copyToClipboard,
}));

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  copyToClipboard.mockClear();
});
afterAll(() => server.close());

const meta = { requestId: "req_test" };
const URL_1 = "https://theta.example/invitationer/samtale/first";
const URL_2 = "https://theta.example/invitationer/samtale/second";

/** The link routes: which link is live, and what was asked of the create route. */
function linkRoutes(joinCount = 0) {
  const asked: unknown[] = [];
  let live = 1;
  server.use(
    http.post("/api/v1/conversations/:id/invite-link", async ({ request }) => {
      const body = (await request.json()) as { replace?: boolean };
      asked.push(body);
      if (body.replace) live = 2;
      return HttpResponse.json(
        { data: { id: live, conversationId: 1, createdBy: null, createdAt: "2026-12-06T10:00:00Z", joinCount: live === 1 ? joinCount : 0 }, meta },
        { status: 201 },
      );
    }),
    http.post("/api/v1/conversations/:id/invite-link/link", () =>
      HttpResponse.json({ data: { url: live === 1 ? URL_1 : URL_2 }, meta }),
    ),
  );
  return asked;
}

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function renderWith(qc: QueryClient, node: ReactNode) {
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

const link = () => screen.getByLabelText("Link til samtalen") as HTMLInputElement;

describe("Inviter med link", () => {
  it("shows the conversation's link, to copy, share and scan", async () => {
    const asked = linkRoutes(3);
    renderWith(client(), <ConversationInviteDialog conversationId={1} name="Fredagsholdet" onClose={() => {}} />);

    expect(screen.getByRole("heading", { name: "Inviter med link" })).toBeInTheDocument();
    await waitFor(() => expect(link().value).toBe(URL_1));
    // Opening asks for the live link, and never for a new one.
    expect(asked).toEqual([{ replace: false }]);
    expect(screen.getByText("3 er kommet med via linket.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Del linket" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Kopiér" }));
    await waitFor(() => expect(copyToClipboard).toHaveBeenCalledWith(URL_1));
    expect(await screen.findByRole("button", { name: "Kopieret!" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Vis QR-kode" }));
    const qr = await screen.findByTestId("qr");
    expect(qr.dataset.url).toBe(URL_1);
    expect(qr.dataset.name).toBe("Fredagsholdet");
  });

  it("makes a new link only after asking, and then shows that one", async () => {
    const asked = linkRoutes(3);
    renderWith(client(), <ConversationInviteDialog conversationId={1} name="Fredagsholdet" onClose={() => {}} />);
    await waitFor(() => expect(link().value).toBe(URL_1));

    fireEvent.click(screen.getByRole("button", { name: "Lav nyt link" }));
    expect(await screen.findByText("Vil du lave et nyt link?")).toBeInTheDocument();
    expect(screen.getByText(/Det gamle link og dets QR-kode holder op med at virke/)).toBeInTheDocument();
    // Asked, not done.
    expect(asked).toEqual([{ replace: false }]);

    const confirm = screen.getAllByRole("button", { name: "Lav nyt link" }).at(-1)!;
    fireEvent.click(confirm);
    await waitFor(() => expect(link().value).toBe(URL_2));
    expect(asked).toEqual([{ replace: false }, { replace: true }]);
    expect(screen.getByText("Der er lavet et nyt link. Det gamle virker ikke længere.")).toBeInTheDocument();
    expect(screen.queryByText("3 er kommet med via linket.")).toBeNull();
  });

  it("does not go on offering the old link when making a new one fails half way", async () => {
    // The replace itself goes through (the old link is revoked); minting the new URL fails, twice.
    let live = 1;
    let mintFailures = 0;
    server.use(
      http.post("/api/v1/conversations/:id/invite-link", async ({ request }) => {
        if (((await request.json()) as { replace?: boolean }).replace) live = 2;
        return HttpResponse.json({ data: { id: live, conversationId: 1, createdBy: null, createdAt: "2026-12-06T10:00:00Z", joinCount: 0 }, meta }, { status: 201 });
      }),
      http.post("/api/v1/conversations/:id/invite-link/link", () => {
        if (live === 2 && mintFailures < 2) {
          mintFailures += 1;
          return HttpResponse.json({ error: { code: "internalError", message: "Nej.", fields: null, retryAfter: null }, meta }, { status: 500 });
        }
        return HttpResponse.json({ data: { url: live === 1 ? URL_1 : URL_2 }, meta });
      }),
    );
    renderWith(client(), <ConversationInviteDialog conversationId={1} name="Fredagsholdet" onClose={() => {}} />);
    await waitFor(() => expect(link().value).toBe(URL_1));

    fireEvent.click(screen.getByRole("button", { name: "Lav nyt link" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Lav nyt link" })).at(-1)!);

    // The replace failed and so did the read after it: the revoked URL is not there to copy, share or scan.
    expect((await screen.findByRole("alert")).textContent).toBe("Linket kunne ikke hentes.");
    expect(mintFailures).toBe(2);
    expect(link().value).toBe("");
    expect(screen.getByRole("button", { name: "Kopiér" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Vis QR-kode" })).toBeDisabled();
    expect(screen.queryByText(/Der er lavet et nyt link/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    await waitFor(() => expect(link().value).toBe(URL_2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not bring the link back into the cache when the dialog closed while a new one was made", async () => {
    linkRoutes();
    const qc = client();
    const view = renderWith(qc, <ConversationInviteDialog conversationId={1} name="Fredagsholdet" onClose={() => {}} />);
    await waitFor(() => expect(link().value).toBe(URL_1));
    fireEvent.click(screen.getByRole("button", { name: "Lav nyt link" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Lav nyt link" })).at(-1)!);
    view.unmount();

    await waitFor(() => expect(qc.isMutating()).toBe(0));
    expect(qc.getQueryData(["v1", "conversation-invite-link", 1])).toBeUndefined();
  });

  it("does not put the revoked link back when a read of the old one answers late", async () => {
    // The first read of the link's URL hangs until after the replace has answered.
    let release: () => void = () => {};
    const hanging = new Promise<void>((resolve) => (release = resolve));
    let urlReads = 0;
    server.use(
      http.post("/api/v1/conversations/:id/invite-link", () =>
        HttpResponse.json({ data: { id: 1, conversationId: 1, createdBy: null, createdAt: "2026-12-06T10:00:00Z", joinCount: 0 }, meta }, { status: 201 }),
      ),
      http.post("/api/v1/conversations/:id/invite-link/link", async () => {
        urlReads += 1;
        if (urlReads === 2) {
          await hanging;
          return HttpResponse.json({ data: { url: URL_1 }, meta });
        }
        return HttpResponse.json({ data: { url: urlReads === 1 ? URL_1 : URL_2 }, meta });
      }),
    );
    const qc = client();
    renderWith(qc, <ConversationInviteDialog conversationId={1} name="Fredagsholdet" onClose={() => {}} />);
    await waitFor(() => expect(link().value).toBe(URL_1));

    // A second read starts (as a refetch would) and is still out when the link is replaced.
    void qc.refetchQueries({ queryKey: ["v1", "conversation-invite-link", 1] });
    await waitFor(() => expect(urlReads).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "Lav nyt link" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Lav nyt link" })).at(-1)!);
    await waitFor(() => expect(link().value).toBe(URL_2));

    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(link().value).toBe(URL_2);
  });

  it("says so when the link cannot be fetched, and tries again", async () => {
    let fail = true;
    server.use(
      http.post("/api/v1/conversations/:id/invite-link", () =>
        fail
          ? HttpResponse.json({ error: { code: "forbidden", message: "Nej.", fields: null, retryAfter: null }, meta }, { status: 403 })
          : HttpResponse.json({ data: { id: 1, conversationId: 1, createdBy: null, createdAt: "2026-12-06T10:00:00Z", joinCount: 0 }, meta }, { status: 201 }),
      ),
      http.post("/api/v1/conversations/:id/invite-link/link", () => HttpResponse.json({ data: { url: URL_1 }, meta })),
    );
    renderWith(client(), <ConversationInviteDialog conversationId={1} name="Fredagsholdet" onClose={() => {}} />);

    expect((await screen.findByRole("alert")).textContent).toBe("Linket kunne ikke hentes.");
    expect(screen.getByRole("button", { name: "Kopiér" })).toBeDisabled();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Prøv igen" }));
    await waitFor(() => expect(link().value).toBe(URL_1));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

const user = (id: number, name: string): UserSummary =>
  ({ id, name, avatar: { small: "", medium: "", large: "" }, isBot: false }) as UserSummary;

function conversation(can: Partial<Conversation["can"]>, others = [user(2, "Bo Bendtsen"), user(3, "Carla Carlsen")]): Conversation {
  return {
    id: 1,
    name: "Fredagsholdet",
    avatar: { small: "", medium: "", large: "" },
    isGroup: true,
    isSelfConversation: false,
    group: null,
    participants: [{ user: user(1, "Anna Andersen"), isSelf: true }, ...others.map((u) => ({ user: u, isSelf: false }))],
    participantCount: others.length + 1,
    formerParticipants: [],
    sharedGroups: [],
    can: { inviteLink: false, removeParticipants: false, ...can },
  } as unknown as Conversation;
}

/** The details, reading the conversation the cache holds. */
function renderDetails(doc: Conversation) {
  const qc = client();
  qc.setQueryData(conversationKey(1), doc);
  // What is cached is the answer: nothing re-reads it under the test.
  qc.setQueryDefaults(conversationKey(1), { staleTime: Infinity });
  renderWith(qc, <ConversationDetailsContent conversationId={1} />);
  return qc;
}

describe("Om samtalen: the link and removing somebody", () => {
  it("offers neither where the server says no", () => {
    renderDetails(conversation({}));
    expect(screen.getByRole("link", { name: "Bo Bendtsen" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Inviter med link" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Fjern/ })).toBeNull();
  });

  it("opens the invite dialog from the details", async () => {
    linkRoutes();
    renderDetails(conversation({ inviteLink: true }));
    fireEvent.click(screen.getByRole("button", { name: "Inviter med link" }));
    await waitFor(() => expect(link().value).toBe(URL_1));
  });

  it.each([
    ["the link is revoked", 204],
    ["there was no link, which is the same to the reader", 404],
  ])("closes the link of a full conversation after the question: %s", async (_case, status) => {
    let revoked = 0;
    server.use(
      http.delete("/api/v1/conversations/:id/invite-link", () => {
        revoked += 1;
        return status === 204
          ? new HttpResponse(null, { status: 204 })
          : HttpResponse.json({ error: { code: "notFound", message: "Nej.", fields: null, retryAfter: null }, meta }, { status: 404 });
      }),
    );
    // Full: nobody can be invited, anybody can still close the door.
    renderDetails(conversation({ inviteLink: false, removeParticipants: true }));
    expect(screen.queryByRole("button", { name: "Inviter med link" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Slå invitationslinket fra" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Vil du slå invitationslinket fra?")).toBeInTheDocument();
    expect(revoked).toBe(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Slå invitationslinket fra" }));

    expect((await screen.findByRole("status")).textContent).toBe("Invitationslinket er slået fra.");
    expect(revoked).toBe(1);
    expect(screen.queryByRole("button", { name: "Slå invitationslinket fra" })).toBeNull();
  });

  it("removes a person only after the question, which says the room will see it", async () => {
    let removed: string | null = null;
    server.use(
      http.delete("/api/v1/conversations/:id/participants/:userId", ({ params }) => {
        removed = String(params.userId);
        return HttpResponse.json({ data: conversation({ removeParticipants: true }, [user(3, "Carla Carlsen")]), meta });
      }),
      http.get("/api/v1/conversations", () =>
        HttpResponse.json({ data: [], page: { nextCursor: null, prevCursor: null, hasMore: false, limit: 20 }, meta }),
      ),
    );
    renderDetails(conversation({ removeParticipants: true }));

    // Everybody else has the button, you do not.
    expect(screen.queryByRole("button", { name: "Fjern fra samtalen: Anna Andersen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Fjern fra samtalen: Carla Carlsen" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fjern fra samtalen: Bo Bendtsen" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Vil du fjerne Bo Bendtsen fra samtalen?")).toBeInTheDocument();
    expect(within(dialog).getByText(/Alle i samtalen kan se, at du har fjernet Bo Bendtsen/)).toBeInTheDocument();
    expect(removed).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "Fjern" }));
    await waitFor(() => expect(removed).toBe("2"));
    // The answer is the conversation without them.
    await waitFor(() => expect(screen.queryByRole("link", { name: "Bo Bendtsen" })).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("link", { name: "Carla Carlsen" })).toBeInTheDocument();
  });

  it("keeps the question open and says so when removing fails", async () => {
    server.use(
      http.delete("/api/v1/conversations/:id/participants/:userId", () =>
        HttpResponse.json({ error: { code: "forbidden", message: "Nej.", fields: null, retryAfter: null }, meta }, { status: 403 }),
      ),
    );
    renderDetails(conversation({ removeParticipants: true }));
    fireEvent.click(screen.getByRole("button", { name: "Fjern fra samtalen: Bo Bendtsen" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Fjern" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Det lykkedes ikke at fjerne personen. Prøv igen.");
    expect(screen.getByRole("link", { name: "Bo Bendtsen" })).toBeInTheDocument();
  });
});
