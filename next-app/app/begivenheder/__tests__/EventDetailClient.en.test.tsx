import { Suspense } from "react";
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ThetaError } from "@theta/api-client";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { LocaleProvider } from "@/lib/i18n/client";
import EventDetailClient from "../[id]/EventDetailClient";

/** The event page in English, signed out: the page chrome and the tabs. The event title stays as written. */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/begivenheder/8",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: null }),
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
}));

vi.mock("@/components/EventDiscussion", () => ({
  EventDiscussion: () => <div data-testid="inline-discussion" />,
}));
vi.mock("@/components/EventComposer", () => ({ EventComposer: () => null }));
vi.mock("@/components/EventRsvpButton", () => ({ EventRsvpButton: () => null }));
vi.mock("@/lib/hooks/useNotifications", () => ({ useMarkOpenedRead: () => {} }));
vi.mock("@/lib/hooks/useEventOrganizers", () => ({ useSetEventMuted: () => ({ mutate: vi.fn(), isSuccess: false }) }));
vi.mock("@/components/ShareButton", () => ({ ShareButton: () => null }));
vi.mock("@/components/AddToCalendarButton", () => ({ AddToCalendarButton: () => null }));

describe("EventDetailClient in English", () => {
  it("speaks English around the event", async () => {
    const params = Promise.resolve({ id: "8" });
    await act(async () => {
      render(
        <LocaleProvider locale="en" enabled>
          <Suspense fallback={null}>
            <EventDetailClient params={params} />
          </Suspense>
        </LocaleProvider>,
      );
    });

    expect(await screen.findByRole("heading", { name: /Fællesspisning/ })).toBeDefined();
    expect(screen.getByText("Public")).toBeDefined();
    expect(screen.getByRole("link", { name: "Sign in to attend" })).toBeDefined();
    expect(screen.getByRole("heading", { name: "Attendees" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Attendees (3)" })).toBeDefined();
    // The sentence around it is `SignInToSee`'s (components/); the words it is handed are ours.
    expect(screen.getByText(/who's attending/)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Interested (1)" }));
    expect(await screen.findByText(/who's interested/)).toBeDefined();
  });
});
