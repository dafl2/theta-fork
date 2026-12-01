import { describe, it, expect, vi, beforeEach } from "vitest";
import { PHONE } from "@/lib/hooks/useIsDesktop";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError } from "@theta/api-client";
import type { ReactNode } from "react";

const { getReportTargetsMock, reportSenderMock } = vi.hoisted(() => ({
  getReportTargetsMock: vi.fn(),
  reportSenderMock: vi.fn(),
}));

vi.mock("@/lib/api/messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/messages")>()),
  getReportTargets: getReportTargetsMock,
  reportSender: reportSenderMock,
}));

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }) }));

import { ReportDialog, useReportPerson } from "../ReportDialog";

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function renderDialog() {
  return render(
    <ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />,
    { wrapper },
  );
}

function problem(code: "notFound" | "internalError", status: number) {
  return new ThetaError({ code, message: "nope", status });
}

beforeEach(() => {
  getReportTargetsMock.mockReset();
  reportSenderMock.mockReset();
  // The app's own default, not `false`: what is under test is that this query
  // overrides it for the one answer that will never change.
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: 1, retryDelay: 0 } },
  });
});

describe("ReportDialog", () => {
  it("does not retry the D7 404, and says the report cannot be filed", async () => {
    // The other account was deleted, or the reader left the thread, between
    // opening the thread and pressing "Anmeld". 404 is the deliberate answer,
    // not a failure — retrying it is retrying a correct answer, and "Prøv
    // igen" is an instruction that cannot succeed.
    getReportTargetsMock.mockRejectedValue(problem("notFound", 404));

    renderDialog();

    expect(
      await screen.findByText(
        "Samtalen eller personen findes ikke længere, så der er ikke noget at anmelde.",
      ),
    ).toBeInTheDocument();
    expect(getReportTargetsMock).toHaveBeenCalledTimes(1);
  });

  it("still retries a failure that might not repeat, and offers 'Prøv igen'", async () => {
    getReportTargetsMock.mockRejectedValue(problem("internalError", 500));

    renderDialog();

    expect(
      await screen.findByText("Anmeldelsen kunne ikke forberedes. Prøv igen."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(getReportTargetsMock.mock.calls.length).toBeGreaterThan(1),
    );
  });

  it("closes from the ✕ in its header, with no Annullér beside Send", async () => {
    getReportTargetsMock.mockRejectedValue(problem("notFound", 404));
    const onClose = vi.fn();
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={onClose} />, { wrapper });

    expect(screen.getByRole("dialog", { name: "Anmeld" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Annullér" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

/**
 * NO SHARED GROUP: THE REPORT GOES TO THETA (OSO-1341). There is no group to
 * pick, the dialog says who will read it, and it is sent without a group.
 */
describe("ReportDialog — to Theta's staff", () => {
  const targets = {
    user: { id: 7, name: "Sofie Spam", username: null, avatar: { small: null, medium: null, large: null } },
    groups: [],
    toStaff: true,
    alreadyReported: false,
    alreadyReportedIllegal: false,
    can: { report: true, reportIllegal: true },
  };

  it("names Theta, offers no group, and waits for a category (OSO-1615)", async () => {
    getReportTargetsMock.mockResolvedValue(targets);
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    const onClose = vi.fn();
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={onClose} />, { wrapper });

    expect(await screen.findByText("Anmeldelsen går til Theta")).toBeInTheDocument();
    expect(
      screen.getByText("I deler ingen grupper, så Thetas medarbejdere ser på den i stedet for en gruppes administratorer."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.getByText("Theta ser kun de beskeder, Sofie Spam har sendt dig. Resten af samtalen er privat."),
    ).toBeInTheDocument();

    // The six categories and nothing else: no "it is spam" to send it without one.
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
    const send = screen.getByRole("button", { name: "Send anmeldelse" });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Svindel" }));
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({ userId: 7, groupId: null, reason: undefined, block: false, category: "fraud" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("needs words with 'Andet ulovligt', and sends them", async () => {
    getReportTargetsMock.mockResolvedValue(targets);
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });

    // Only Theta's route: no choice between the group's admins and Theta.
    fireEvent.click(await screen.findByRole("radio", { name: "Andet ulovligt" }));
    expect(screen.queryByRole("radio", { name: /^Bryder gruppens regler/ })).toBeNull();
    const send = screen.getByRole("button", { name: "Send anmeldelse" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Skriv kort, hvad der er ulovligt"), { target: { value: "Afpresning" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Blokér afsenderen og skjul samtalen" }));
    fireEvent.click(send);
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({
      userId: 7,
      groupId: null,
      reason: "Afpresning",
      block: true,
      category: "other",
    });
  });

  it("says there is nothing to report when they wrote nothing, instead of a dead button", async () => {
    getReportTargetsMock.mockResolvedValue({ ...targets, can: { report: false, reportIllegal: false } });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });

    expect(
      await screen.findByText("Sofie Spam har ikke skrevet noget til dig, så der er intet at anmelde."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send anmeldelse" })).toBeNull();
    expect(screen.queryByText(/Theta ser kun de beskeder/)).toBeNull();
  });
});

/** OSO-1532: on a phone, reporting somebody is the Anmeld page, not a dialog. */
/**
 * A SHARED GROUP: THE FORM STARTS WITH ONE CHOICE (OSO-1594). "Bryder gruppens
 * regler" is the report as it was, to one shared group's admins; "Ulovligt
 * indhold" goes to Theta with a category and no group.
 */
describe("ReportDialog — the group's admins or Theta", () => {
  const targets = {
    user: { id: 7, name: "Sofie Spam", username: null, avatar: { small: null, medium: null, large: null } },
    groups: [{ id: 3, slug: "3", name: "Strikkeklubben" }],
    toStaff: false,
    alreadyReported: false,
    alreadyReportedIllegal: false,
    can: { report: true, reportIllegal: true },
  };

  it("chooses nothing for the reader, and Send waits", async () => {
    getReportTargetsMock.mockResolvedValue(targets);
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(await screen.findByRole("radio", { name: /^Bryder gruppens regler/ })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /^Ulovligt indhold/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Send anmeldelse" })).toBeDisabled();
    expect(screen.queryByRole("combobox")).toBeNull();
    // The block tick is there whichever way it goes.
    expect(screen.getByRole("checkbox", { name: "Blokér afsenderen og skjul samtalen" })).toBeInTheDocument();
  });

  it("sends a rule report to the shared group's admins, with no category", async () => {
    getReportTargetsMock.mockResolvedValue(targets);
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    fireEvent.click(await screen.findByRole("radio", { name: /^Bryder gruppens regler/ }));
    expect(screen.getByRole("combobox")).toHaveValue("3");
    expect(
      screen.getByText("Gruppens administratorer ser kun de beskeder, Sofie Spam har sendt dig. Resten af samtalen er privat."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({ userId: 7, groupId: 3, reason: undefined, block: false });
  });

  it("sends illegal content to Theta with its category and no group", async () => {
    getReportTargetsMock.mockResolvedValue(targets);
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    fireEvent.click(await screen.findByRole("radio", { name: /^Ulovligt indhold/ }));
    expect(screen.queryByRole("combobox")).toBeNull();
    const send = screen.getByRole("button", { name: "Send anmeldelse" });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Trusler eller vold" }));
    expect(
      screen.getByText("Theta ser kun de beskeder, Sofie Spam har sendt dig. Resten af samtalen er privat."),
    ).toBeInTheDocument();
    fireEvent.click(send);
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({
      userId: 7,
      groupId: null,
      reason: undefined,
      block: false,
      category: "threats",
    });
  });

  it("does not send a category picked before going back to the group's rules", async () => {
    getReportTargetsMock.mockResolvedValue(targets);
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    fireEvent.click(await screen.findByRole("radio", { name: /^Ulovligt indhold/ }));
    fireEvent.click(screen.getByRole("radio", { name: "Andet ulovligt" }));
    fireEvent.click(screen.getByRole("radio", { name: /^Bryder gruppens regler/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({ userId: 7, groupId: 3, reason: undefined, block: false });
  });
});

/** OSO-1594, review round 1: the two routes are two reports, one each. */
describe("ReportDialog — one report per route", () => {
  const user = { id: 7, name: "Sofie Spam", username: null, avatar: { small: null, medium: null, large: null } };
  const shared = { user, groups: [{ id: 3, slug: "3", name: "Strikkeklubben" }], toStaff: false };

  it("after a report to the group's admins, says so and offers Theta's route alone", async () => {
    getReportTargetsMock.mockResolvedValue({
      ...shared,
      alreadyReported: true,
      alreadyReportedIllegal: false,
      can: { report: false, reportIllegal: true },
    });
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(
      await screen.findByText(
        "Du har allerede anmeldt personen til en gruppes administratorer. Du kan stadig anmelde ulovligt indhold til Theta.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /^Bryder gruppens regler/ })).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    const send = screen.getByRole("button", { name: "Send anmeldelse" });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Hadtale" }));
    fireEvent.click(send);
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toMatchObject({ groupId: null, category: "hate_speech" });
  });

  it("after a report to Theta as illegal, says so and offers the group's admins alone", async () => {
    getReportTargetsMock.mockResolvedValue({
      ...shared,
      alreadyReported: false,
      alreadyReportedIllegal: true,
      can: { report: true, reportIllegal: false },
    });
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(await screen.findByText("Du har allerede anmeldt ulovligt indhold fra personen til Theta.")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("combobox")).toHaveValue("3");
    fireEvent.click(screen.getByRole("button", { name: "Send anmeldelse" }));
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({ userId: 7, groupId: 3, reason: undefined, block: false });
  });

  it("with both filed, says the person is reported and offers only Luk", async () => {
    getReportTargetsMock.mockResolvedValue({
      ...shared,
      alreadyReported: true,
      alreadyReportedIllegal: true,
      can: { report: false, reportIllegal: false },
    });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(await screen.findByText(/Du har allerede anmeldt Sofie Spam i denne samtale/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send anmeldelse" })).toBeNull();
  });

  it("with no shared group and a report without a category filed, says so and offers the categories", async () => {
    getReportTargetsMock.mockResolvedValue({
      user,
      groups: [],
      toStaff: true,
      alreadyReported: true,
      alreadyReportedIllegal: false,
      can: { report: false, reportIllegal: true },
    });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(
      await screen.findByText("Du har allerede anmeldt personen til Theta. Du kan stadig anmelde ulovligt indhold."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Send anmeldelse" })).toBeDisabled();
  });

  it("with no shared group and the illegal report filed, nothing is left to file (OSO-1615)", async () => {
    // The server would still take one without a category; this form no longer sends it.
    getReportTargetsMock.mockResolvedValue({
      user,
      groups: [],
      toStaff: true,
      alreadyReported: false,
      alreadyReportedIllegal: true,
      can: { report: true, reportIllegal: false },
    });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(await screen.findByText(/Du har allerede anmeldt Sofie Spam i denne samtale/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send anmeldelse" })).toBeNull();
  });

  it("with no shared group, files the report as it was against a server from before the categories", async () => {
    getReportTargetsMock.mockResolvedValue({ user, groups: [], toStaff: true, alreadyReported: false, can: { report: true } });
    reportSenderMock.mockResolvedValue({ blocked: false, declined: false });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    const send = await screen.findByRole("button", { name: "Send anmeldelse" });
    await waitFor(() => expect(send).toBeEnabled());
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(send);
    await waitFor(() => expect(reportSenderMock).toHaveBeenCalledTimes(1));
    expect(reportSenderMock.mock.calls[0]![1]).toEqual({ userId: 7, groupId: null, reason: undefined, block: false });
  });

  it("offers the report as it was against a server from before the new fields", async () => {
    getReportTargetsMock.mockResolvedValue({ ...shared, alreadyReported: false, can: { report: true } });
    render(<ReportDialog conversationId={1} defaultBlock={false} onClose={() => {}} />, { wrapper });
    expect(await screen.findByRole("combobox")).toHaveValue("3");
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("useReportPerson", () => {
  function Opener() {
    const report = useReportPerson({ conversationId: 4, defaultBlock: true });
    return (
      <>
        <button type="button" onClick={() => report.start(7)}>
          Anmeld
        </button>
        {report.dialog}
      </>
    );
  }
  function phone(matches: boolean) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({ matches: matches && query === PHONE, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
  }

  it("opens the Anmeld page on a phone", () => {
    phone(true);
    push.mockClear();
    render(<Opener />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(push).toHaveBeenCalledWith("/anmeld?samtale=4&person=7&bloker=1");
    expect(screen.queryByRole("dialog")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("opens the dialog from `sm` up", () => {
    phone(false);
    push.mockClear();
    getReportTargetsMock.mockReturnValue(new Promise(() => {}));
    render(<Opener />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "Anmeld" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
