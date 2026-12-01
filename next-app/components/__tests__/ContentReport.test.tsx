import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PHONE } from "@/lib/hooks/useIsDesktop";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }) }));
const me = vi.hoisted(() => ({ id: 1 }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: { id: me.id } }) }));

import { ContentReportForm as Form, contentReportHref, useContentReport, type ReportedContent, type ReportRoutes } from "../ContentReport";

/** Both routes open, as for an ordinary member, unless a test says otherwise. */
const BOTH: ReportRoutes = { rules: true, illegal: true };
function ContentReportForm(props: ReportedContent & { onDone: () => void; routes?: ReportRoutes }) {
  return <Form routes={BOTH} {...props} />;
}

const meta = { requestId: "req_test" };
let flagged: unknown = null;
let illegal: unknown = null;
const server = setupServer(
  http.post("/api/v1/posts/:id/reports", async ({ request }) => {
    illegal = await request.json();
    return HttpResponse.json({ data: { id: 9, status: "pending", createdAt: "2026-11-24T10:00:00Z" }, meta }, { status: 201 });
  }),
  http.get("/api/v1/groups/:ref/rules", () => HttpResponse.json({ data: [], meta: { ...meta, nextCursor: null } })),
  http.post("/api/v1/posts/:id/flags", async ({ request }) => {
    flagged = await request.json();
    return HttpResponse.json({ data: { id: 5, status: "pending" }, meta }, { status: 201 });
  }),
);
beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  flagged = null;
  illegal = null;
  push.mockClear();
  me.id = 1;
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

function wrap(node: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
}

/** The receipt's own "Luk": in a dialog the header's ✕ is named the same, and comes first. */
const closeReceipt = () => screen.getAllByRole("button", { name: "Luk" }).at(-1)!;

/** The form's first choice (OSO-1594): to the group's admins, the report as it always was. */
const chooseRules = () => fireEvent.click(screen.getByRole("radio", { name: /^Bryder gruppens regler/ }));
const chooseIllegal = () => fireEvent.click(screen.getByRole("radio", { name: /^Ulovligt indhold/ }));

/** Once the route is chosen, the group's rules are in and Send is live. */
async function sendReport() {
  // No choice to make where the group's route is the only one open.
  const rules = screen.queryByRole<HTMLInputElement>("radio", { name: /^Bryder gruppens regler/ });
  if (rules && !rules.checked) chooseRules();
  const send = screen.getByRole("button", { name: "Send anmeldelse" });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
}

function phone(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: matches && query === PHONE, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
}

function Opener({ content, can = BOTH }: { content: ReportedContent; can?: ReportRoutes }) {
  const report = useContentReport({ ...content, can });
  return (
    <>
      {report.done ? <p>Anmeldt</p> : <button type="button" onClick={report.start}>Anmeld</button>}
      {report.dialog}
    </>
  );
}

/** OSO-1532: one report form, a dialog from `sm` up and its own page on a phone. */
describe("ContentReport", () => {
  it("files the report with the reason written", async () => {
    const onDone = vi.fn();
    render(wrap(<ContentReportForm postId={42} groupId={7} kind="post" onDone={onDone} />));
    chooseRules();
    fireEvent.change(screen.getByLabelText("Hvad er problemet?"), { target: { value: "spam" } });
    await sendReport();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(flagged).toMatchObject({ reason: "spam" });
  });

  it("holds the picker's place, dimmed, and Send while the group's rules load", async () => {
    let answer!: () => void;
    server.use(
      http.get("/api/v1/groups/:ref/rules", async () => {
        await new Promise<void>((r) => (answer = r));
        return HttpResponse.json({
          data: [{ id: 3, position: 1, title: "Vær venlig", body: "" }],
          meta: { ...meta, nextCursor: null },
        });
      }),
    );
    render(wrap(<ContentReportForm postId={48} groupId={7} kind="post" onDone={vi.fn()} />));
    chooseRules();
    const waiting = await screen.findByRole("combobox");
    expect(waiting).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send anmeldelse" })).toBeDisabled();
    answer();
    await waitFor(() => expect(screen.getByRole("combobox")).toBeEnabled());
    expect(screen.getByRole("option", { name: "1. Vær venlig" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send anmeldelse" })).toBeEnabled();
  });

  it("says so when the report could not be sent", async () => {
    server.use(http.post("/api/v1/posts/:id/flags", () => HttpResponse.error()));
    const onDone = vi.fn();
    render(wrap(<ContentReportForm postId={43} groupId={7} kind="comment" onDone={onDone} />));
    await sendReport();
    expect(await screen.findByRole("alert")).toHaveTextContent("Anmeldelsen kunne ikke sendes. Prøv igen.");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("opens a dialog from `sm` up, and the menu then says it is reported", async () => {
    phone(false);
    render(wrap(<Opener content={{ postId: 44, groupId: 7, kind: "comment" }} can={{ rules: true, illegal: false }} />));
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(screen.getByRole("dialog", { name: "Anmeld kommentar" })).toBeInTheDocument();
    await sendReport();
    expect(await screen.findByText("Anmeldt")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("reports a comment that has no group, with no rule to cite", async () => {
    expect(contentReportHref({ postId: 46, kind: "comment" })).toBe("/anmeld?kommentar=46");
    const onDone = vi.fn();
    render(wrap(<ContentReportForm postId={46} groupId={null} kind="comment" onDone={onDone} />));
    chooseRules();
    expect(screen.queryByRole("combobox")).toBeNull();
    await sendReport();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("tells every menu showing the post, and only the person who reported it", async () => {
    phone(false);
    const content = { postId: 47, groupId: 7, kind: "post" } as const;
    const can = { rules: true, illegal: false };
    const view = render(
      wrap(
        <>
          <Opener content={content} can={can} />
          <Opener content={content} can={can} />
        </>,
      ),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Anmeld" })[0]!);
    await sendReport();
    await waitFor(() => expect(screen.getAllByText("Anmeldt")).toHaveLength(2));
    view.unmount();

    me.id = 2;
    render(wrap(<Opener content={content} can={can} />));
    expect(screen.getByRole("button", { name: "Anmeld" })).toBeInTheDocument();
  });

  it("goes to the Anmeld page on a phone", () => {
    phone(true);
    const content = { postId: 45, groupId: 7, kind: "post" } as const;
    render(wrap(<Opener content={content} />));
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(push).toHaveBeenCalledWith(contentReportHref(content));
    expect(contentReportHref(content)).toBe("/anmeld?opslag=45&gruppe=7");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/** OSO-1594: the form starts with one choice, and "Ulovligt indhold" goes to Theta. */
describe("ContentReport — ulovligt indhold", () => {
  it("chooses nothing for the reader, and Send waits for the choice", () => {
    render(wrap(<ContentReportForm postId={50} groupId={7} kind="post" onDone={vi.fn()} />));
    for (const radio of screen.getAllByRole<HTMLInputElement>("radio")) expect(radio.checked).toBe(false);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Send anmeldelse" })).toBeDisabled();
    expect(screen.getByText("Går til Theta. Gruppens administratorer får det ikke at vide.")).toBeInTheDocument();
  });

  it("sends the category to Theta and not to the group's queue, then says who reads it", async () => {
    const onDone = vi.fn();
    render(wrap(<ContentReportForm postId={51} groupId={7} kind="post" onDone={onDone} />));
    chooseIllegal();
    const send = screen.getByRole("button", { name: "Send anmeldelse" });
    expect(send).toBeDisabled();
    for (const name of ["Trusler eller vold", "Hadtale", "Seksuelt materiale med børn", "Deling af intime billeder uden samtykke", "Svindel", "Andet ulovligt"]) {
      expect(screen.getByRole("radio", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("radio", { name: "Hadtale" }));
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Tak for din anmeldelseThetas team kigger på den. Gruppens administratorer får det ikke at vide.",
    );
    expect(illegal).toEqual({ category: "hate_speech", text: null });
    expect(flagged).toBeNull();
    // The choice is gone with the form; the receipt's own button closes.
    expect(screen.queryByRole("radio")).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    expect(onDone).toHaveBeenCalled();
  });

  it("needs the reader's words for Andet ulovligt, and sends them", async () => {
    render(wrap(<ContentReportForm postId={52} groupId={7} kind="comment" onDone={vi.fn()} />));
    chooseIllegal();
    fireEvent.click(screen.getByRole("radio", { name: "Andet ulovligt" }));
    const send = screen.getByRole("button", { name: "Send anmeldelse" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Skriv kort, hvad der er ulovligt"), { target: { value: "  " } });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Skriv kort, hvad der er ulovligt"), { target: { value: " Salg af våben " } });
    fireEvent.click(send);
    await waitFor(() => expect(illegal).toEqual({ category: "other", text: "Salg af våben" }));
  });

  it("says it is already with Theta on the server's 409, and that it failed on anything else", async () => {
    server.use(
      http.post("/api/v1/posts/:id/reports", () =>
        HttpResponse.json({ error: { code: "conflict", message: "Du har allerede anmeldt dette indhold." }, meta }, { status: 409 }),
      ),
    );
    const first = render(wrap(<ContentReportForm postId={53} groupId={7} kind="post" onDone={vi.fn()} />));
    chooseIllegal();
    fireEvent.click(screen.getByRole("radio", { name: "Svindel" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Du har allerede anmeldt det her til Theta. Teamet kigger på det.");
    first.unmount();

    server.use(http.post("/api/v1/posts/:id/reports", () => HttpResponse.error()));
    render(wrap(<ContentReportForm postId={54} groupId={7} kind="post" onDone={vi.fn()} />));
    chooseIllegal();
    fireEvent.click(screen.getByRole("radio", { name: "Svindel" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Anmeldelsen blev ikke sendt. Prøv igen.");
    expect(screen.getByRole("radio", { name: "Svindel" })).toBeChecked();
  });

  it("shows the server's own words when it refuses, such as the daily cap", async () => {
    server.use(
      http.post("/api/v1/posts/:id/reports", () =>
        HttpResponse.json(
          { error: { code: "rateLimited", message: "Du kan højst sende 20 anmeldelser i døgnet. Prøv igen senere." }, meta },
          { status: 429 },
        ),
      ),
    );
    render(wrap(<ContentReportForm postId={55} groupId={7} kind="post" onDone={vi.fn()} />));
    chooseIllegal();
    fireEvent.click(screen.getByRole("radio", { name: "Svindel" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Du kan højst sende 20 anmeldelser i døgnet. Prøv igen senere.");
  });
});

/**
 * OSO-1594, review round 1: Theta's route is open to anybody who reads the
 * content and did not write it, and the two routes are two reports.
 */
describe("ContentReport — the routes open to the reader", () => {
  it("gives a moderator or a non-member Theta's route alone: no choice, the categories at once", async () => {
    phone(false);
    render(wrap(<Opener content={{ postId: 60, groupId: 7, kind: "post" }} can={{ rules: false, illegal: true }} />));
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(screen.queryByRole("radio", { name: /^Bryder gruppens regler/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /^Ulovligt indhold/ })).toBeNull();
    expect(
      screen.getByText("Anmeldelsen går til Theta som ulovligt indhold. Gruppens administratorer får det ikke at vide."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Hadtale" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Tak for din anmeldelse");
    expect(illegal).toEqual({ category: "hate_speech", text: null });
    fireEvent.click(closeReceipt());
    // Their one route is used.
    expect(await screen.findByText("Anmeldt")).toBeInTheDocument();
  });

  it("offers nothing to somebody with neither route, such as the author", () => {
    function Probe() {
      const report = useContentReport({ postId: 61, kind: "post", can: { rules: false, illegal: false } });
      return <p>{report.offered ? "offered" : "not offered"}</p>;
    }
    render(wrap(<Probe />));
    expect(screen.getByText("not offered")).toBeInTheDocument();
  });

  it("keeps Theta's route on offer after a rule report, and then shows it alone", async () => {
    phone(false);
    render(wrap(<Opener content={{ postId: 62, groupId: 7, kind: "post" }} />));
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    await sendReport();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Not "Anmeldt": the report to Theta is still theirs to file.
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(screen.queryByRole("radio", { name: /^Bryder gruppens regler/ })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Svindel" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    expect(await screen.findByRole("status")).toBeInTheDocument();
    fireEvent.click(closeReceipt());
    expect(await screen.findByText("Anmeldt")).toBeInTheDocument();
  });

  it("keeps the group's route on offer after a report to Theta, and then shows it alone", async () => {
    phone(false);
    render(wrap(<Opener content={{ postId: 63, groupId: 7, kind: "post" }} />));
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    chooseIllegal();
    fireEvent.click(screen.getByRole("radio", { name: "Svindel" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    // The receipt stays although its route is now used.
    expect(await screen.findByRole("status")).toHaveTextContent("Tak for din anmeldelse");
    fireEvent.click(closeReceipt());
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(screen.queryByRole("radio")).toBeNull();
    await sendReport();
    await waitFor(() => expect(flagged).not.toBeNull());
    expect(await screen.findByText("Anmeldt")).toBeInTheDocument();
  });
});
