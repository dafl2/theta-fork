import { Suspense } from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ThetaError } from "@theta/api-client";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import EventDetailClient from "../[id]/EventDetailClient";

/**
 * THE EDITORS' "ANMODNINGER" TAB (invite-only events spec): beside Deltagere
 * and Interesserede for `can.manageAttendance` only, counted by
 * `pendingRequestCount`, and opened by `?fane=anmodninger` — where the
 * request notifications link.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

// `?rediger=` — the app's event screen opens a part of the page for editing.
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/begivenheder/8",
  useSearchParams: () => new URLSearchParams(search),
}));

// What the anonymous form sends, and how the server answers it (a case may set it).
const signupMutate = vi.hoisted(() => vi.fn());
// Signed out unless a case says otherwise.
const me = vi.hoisted(() => ({ current: null as null | { id: number; name: string } }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: me.current }),
}));

// The reader is signed out, and `/me` has answered: the sheet's query is
// gated off (`enabled: false`) and the sign-in arm draws from this fact.
vi.mock("@/lib/hooks/useSignedIn", () => ({
  useSignedIn: () => false,
}));

const event = {
  id: 8,
  title: "Fællesspisning",
  description: null,
  faq: [],
  location: null,
  locationUrl: null,
  startsAt: "2026-09-11T15:00:00.000Z",
  endsAt: null,
  isPrivate: false,
  isPubliclyVisible: true,
  isPublic: false,
  openSignup: false,
  signupGroup: null,
  capacity: null,
  coverUploadId: null,
  coverUrl: null,
  createdAt: "2026-09-01T00:00:00.000Z",
  createdBy: null,
  editors: [],
  hostGroup: null,
  muted: false,
  groups: [],
  discussionGroupId: null,
  rsvpSummary: { goingCount: 3, interestedCount: 1, notGoingCount: 0 },
  myRsvp: null,
  goingAvatars: [],
  commentCount: 0, postCount: 0,
  can: {
    edit: false,
    delete: false,
    rsvp: false,
    rsvpGoing: false,
    comment: false,
    commentWithAttachment: false,
    readDiscussion: true,
  },
} as unknown as ThetaEvent;

vi.mock("@/lib/hooks/useEvents", () => ({
  useV1Event: () => ({ data: event, isLoading: false, error: null }),
  useV1EventRsvps: () => ({
    data: undefined,
    error: new ThetaError({
      code: "unauthenticated",
      message: "Du skal være logget ind.",
      status: 401,
    }),
    hasNextPage: false,
  }),
  useDeleteEvent: () => ({ mutate: vi.fn(), isPending: false }),
  useEventSignup: () => ({ mutate: signupMutate, isPending: false }),
}));

vi.mock("@/components/EventDiscussion", () => ({
  EventDiscussion: () => <div data-testid="inline-discussion" />,
}));
// The composer stands in by which part of the event it edits.
vi.mock("@/components/EventComposer", () => ({
  EventComposer: ({ section }: { section?: string }) => <div data-testid={`composer-${section}`} />,
}));
// Stands in by what it would send: whether the answer also joins the group.
vi.mock("@/components/EventRsvpButton", () => ({
  EventRsvpButton: ({ joinGroup }: { joinGroup?: boolean }) => (
    <div data-testid="rsvp" data-join={String(joinGroup ?? false)} />
  ),
}));
vi.mock("@/lib/hooks/useNotifications", () => ({ useMarkOpenedRead: () => {} }));
vi.mock("@/lib/hooks/useEventOrganizers", () => ({ useSetEventMuted: () => ({ mutate: vi.fn(), isSuccess: false }) }));
// Stands in by what it says and what it would share.
vi.mock("@/components/ShareButton", () => ({
  ShareButton: ({ label, path }: { label: string; path: string }) => (
    <span data-testid="share" data-label={label} data-path={path} />
  ),
}));

vi.mock("@/components/AddToCalendarButton", () => ({ AddToCalendarButton: () => null }));
vi.mock("@/components/EventAttendanceRequests", () => ({
  EventAttendanceRequests: () => <div data-testid="requests" />,
  RemoveAttendeeButton: () => null,
}));
// The attendee side's own request block is not what this file is about.
vi.mock("@/components/EventAttendanceRequest", () => ({ EventAttendanceRequest: () => null }));


async function renderPage() {
  const params = Promise.resolve({ id: "8" });
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <EventDetailClient params={params} />
      </Suspense>,
    );
  });
}

afterEach(() => {
  search = "";
});

describe("EventDetailClient — the requests tab", () => {
  beforeEach(() => {
    Object.assign(event, {
      inviteOnly: true,
      pendingRequestCount: 4,
      can: { ...event.can, manageAttendance: true },
    });
  });

  it("is a tab beside the two, counted, for an editor", async () => {
    await renderPage();
    const tab = screen.getByRole("button", { name: "Anmodninger om at deltage (4)" });
    expect(tab).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("requests")).toBeNull();
    fireEvent.click(tab);
    expect(screen.getByTestId("requests")).toBeDefined();
    expect(tab).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Deltagere (3)" }));
    expect(screen.queryByTestId("requests")).toBeNull();
  });

  it("opens on it from ?fane=anmodninger", async () => {
    search = "fane=anmodninger";
    await renderPage();
    expect(screen.getByTestId("requests")).toBeDefined();
    expect(screen.getByRole("button", { name: "Anmodninger om at deltage (4)" })).toHaveAttribute("aria-pressed", "true");
  });

  it("is not there for anybody else, even from the link", async () => {
    search = "fane=anmodninger";
    Object.assign(event, { pendingRequestCount: null, can: { ...event.can, manageAttendance: false } });
    await renderPage();
    expect(screen.queryByRole("button", { name: /Anmodninger/ })).toBeNull();
    expect(screen.queryByTestId("requests")).toBeNull();
  });
});
