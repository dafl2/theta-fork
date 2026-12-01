import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { useV1Event, type ThetaEvent } from "@/lib/hooks/useEvents";
import { EventAttendanceRequest } from "../EventAttendanceRequest";

/**
 * INVITE-ONLY EVENTS (spec 2026-10-30), the attendee's side: a viewer who is
 * not on the list asks to attend, with an optional note; sees the request
 * waiting, and may withdraw it; and sees a decline with the organisers'
 * message and nothing to press.
 *
 * The component draws from the cached event, as the page does, so these
 * drive it through `useV1Event` and check that the mutation's answer reaches
 * the screen without a page of its own.
 */

type Request = NonNullable<ThetaEvent["myAttendanceRequest"]>;

const requests: { method: string; body: unknown }[] = [];
const summary = { goingCount: 2, interestedCount: 0, notGoingCount: 0 };
let putAnswer: "ok" | "conflict" | "error" = "ok";

const pending = (note: string | null): Request => ({
  status: "pending",
  note,
  responseMessage: null,
  createdAt: "2026-10-30T10:00:00.000Z",
  decidedAt: null,
});

const server = setupServer(
  http.put("/api/v1/events/:id/attendance-request", async ({ request }) => {
    const body = (await request.json()) as { note: string | null };
    requests.push({ method: "PUT", body });
    if (putAnswer === "conflict") {
      return HttpResponse.json(
        { error: { code: "conflict", message: "Konflikt.", status: 409 }, meta: { requestId: "t" } },
        { status: 409 },
      );
    }
    if (putAnswer === "error") {
      return HttpResponse.json(
        { error: { code: "internal", message: "Fejl.", status: 500 }, meta: { requestId: "t" } },
        { status: 500 },
      );
    }
    return HttpResponse.json({
      data: { myAttendanceRequest: pending(body.note), rsvpSummary: summary, myRsvp: null },
      meta: { requestId: "t" },
    });
  }),
  http.delete("/api/v1/events/:id/attendance-request", () => {
    requests.push({ method: "DELETE", body: null });
    return HttpResponse.json({
      data: { myAttendanceRequest: null, rsvpSummary: summary, myRsvp: null },
      meta: { requestId: "t" },
    });
  }),
  // The re-read behind every write: hold it, so the spliced state is what shows.
  http.get("/api/v1/events/:id", () => new Promise<never>(() => {})),
);

beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  requests.length = 0;
  putAnswer = "ok";
});
afterAll(() => server.close());

function makeEvent(request: Request | null, canRequest: boolean): ThetaEvent {
  return {
    id: 8,
    title: "Fællesspisning",
    inviteOnly: true,
    myAttendanceRequest: request,
    rsvpSummary: summary,
    myRsvp: null,
    can: { rsvp: false, rsvpGoing: false, requestAttendance: canRequest, manageAttendance: false },
  } as unknown as ThetaEvent;
}

function Harness() {
  const { data } = useV1Event(8);
  if (!data) return null;
  return (
    <EventAttendanceRequest
      eventId={8}
      request={data.myAttendanceRequest}
      canRequest={data.can.requestAttendance}
      question={data.requestQuestion}
    />
  );
}

function renderWith(event: ThetaEvent) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
  queryClient.setQueryData(["v1", "event", 8], event);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return render(<Harness />, { wrapper });
}

describe("EventAttendanceRequest", () => {
  it("asks with a labelled, counted note, and then shows the request waiting", async () => {
    renderWith(makeEvent(null, true));
    fireEvent.click(screen.getByRole("button", { name: "Anmod om at deltage" }));

    const dialog = screen.getByRole("dialog", { name: "Anmod om at deltage" });
    const note = within(dialog).getByRole("textbox", { name: "Besked til arrangørerne (valgfri)" });
    expect(note).toHaveAttribute("maxLength", "500");
    expect(note).toHaveAccessibleDescription("Højst 500 tegn.");
    expect(within(dialog).getByText("0/500")).toBeInTheDocument();

    fireEvent.change(note, { target: { value: "  Jeg er Adas nabo  " } });
    expect(within(dialog).getByText("20/500")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send anmodning" }));

    expect(await screen.findByText("Din anmodning afventer arrangørernes svar")).toBeInTheDocument();
    expect(requests).toEqual([{ method: "PUT", body: { note: "Jeg er Adas nabo" } }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Din besked")).toBeInTheDocument();
    expect(screen.getByText("Jeg er Adas nabo")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Anmod om at deltage" })).toBeNull();
    // Said where a screen reader hears it.
    expect(screen.getByRole("status")).toHaveTextContent("Din anmodning afventer arrangørernes svar");
  });

  it("asks the organisers' question as the note's label, and the answer may be skipped (OSO-1340)", async () => {
    renderWith({ ...makeEvent(null, true), requestQuestion: "Hvem kender du i foreningen?" });
    fireEvent.click(screen.getByRole("button", { name: "Anmod om at deltage" }));
    const dialog = screen.getByRole("dialog", { name: "Anmod om at deltage" });
    expect(within(dialog).getByRole("textbox", { name: "Hvem kender du i foreningen? (valgfri)" })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send anmodning" }));
    await screen.findByText("Din anmodning afventer arrangørernes svar");
    expect(requests).toEqual([{ method: "PUT", body: { note: null } }]);
  });

  it("sends no note as null", async () => {
    renderWith(makeEvent(null, true));
    fireEvent.click(screen.getByRole("button", { name: "Anmod om at deltage" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmodning" }));
    await screen.findByText("Din anmodning afventer arrangørernes svar");
    expect(requests).toEqual([{ method: "PUT", body: { note: null } }]);
  });

  it("keeps the dialog and says so when the send fails", async () => {
    putAnswer = "error";
    renderWith(makeEvent(null, true));
    fireEvent.click(screen.getByRole("button", { name: "Anmod om at deltage" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmodning" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Noget gik galt. Prøv igen.");
  });

  it("closes the dialog on a 409 and says the page was brought up to date", async () => {
    putAnswer = "conflict";
    renderWith(makeEvent(null, true));
    fireEvent.click(screen.getByRole("button", { name: "Anmod om at deltage" }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmodning" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Siden er opdateret/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("withdraws a pending request, and may ask again", async () => {
    renderWith(makeEvent(pending("Hej"), false));
    expect(screen.getByText("Din anmodning afventer arrangørernes svar")).toBeInTheDocument();
    expect(screen.getByText("Hej")).toBeInTheDocument();
    // Invited on another address than the account's? Wait, or ask the organisers.
    expect(screen.getByText(/inviteret på en anden e-mailadresse/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Træk anmodning tilbage" }));
    expect(await screen.findByText("Din anmodning er trukket tilbage.")).toBeInTheDocument();
    expect(requests).toEqual([{ method: "DELETE", body: null }]);
    expect(screen.queryByText("Din anmodning afventer arrangørernes svar")).toBeNull();
    expect(screen.getByRole("button", { name: "Anmod om at deltage" })).toBeInTheDocument();
  });

  it("shows a decline with the organisers' message, and nothing to press", () => {
    renderWith(
      makeEvent(
        {
          status: "declined",
          note: "Må jeg komme?",
          responseMessage: "Desværre er der kun plads til medlemmer.",
          createdAt: "2026-10-30T10:00:00.000Z",
          decidedAt: "2026-10-30T12:00:00.000Z",
        },
        false,
      ),
    );
    expect(screen.getByText("Din anmodning blev afvist")).toBeInTheDocument();
    expect(screen.getByText("Besked fra arrangørerne")).toBeInTheDocument();
    expect(screen.getByText("Desværre er der kun plads til medlemmer.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    // Decided: the other-address hint belongs to a waiting request only.
    expect(screen.queryByText(/inviteret på en anden e-mailadresse/)).toBeNull();
  });

  it("shows a decline without a message as just the decline", () => {
    renderWith(
      makeEvent(
        { status: "declined", note: null, responseMessage: null, createdAt: "2026-10-30T10:00:00.000Z", decidedAt: null },
        false,
      ),
    );
    expect(screen.getByText("Din anmodning blev afvist")).toBeInTheDocument();
    expect(screen.queryByText("Besked fra arrangørerne")).toBeNull();
  });
});
