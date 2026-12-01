import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { components, PostCard as V1PostCard } from "@theta/api-client";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { EventCard } from "../EventCard";
import { EventFeedCard } from "../EventFeedCard";

/**
 * "Efter invitation" (invite-only events, 2026-10-30): on the event cards
 * and on the feed's event card, in words — not a colour alone.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();

function listEvent(over: Partial<ThetaEvent>): ThetaEvent {
  return {
    id: 8,
    title: "Fællesspisning",
    startsAt: inAWeek,
    endsAt: null,
    location: null,
    coverUrl: null,
    isPubliclyVisible: false,
    inviteOnly: false,
    goingAvatars: [],
    rsvpSummary: { goingCount: 0, interestedCount: 0, notGoingCount: 0 },
    postCount: 0,
    groups: [],
    ...over,
  } as unknown as ThetaEvent;
}

type FeedEvent = components["schemas"]["FeedEvent"];
function feedEvent(inviteOnly: boolean): FeedEvent {
  return {
    id: 77,
    title: "Fællesspisning",
    startsAt: inAWeek,
    endsAt: null,
    location: null,
    coverUrl: null,
    inviteOnly,
    rsvpSummary: { goingCount: 0, interestedCount: 0, notGoingCount: 0 },
    myRsvp: null,
    can: { rsvp: false, rsvpGoing: false },
  } as unknown as FeedEvent;
}
const post = {
  id: 5,
  group: { id: 1, name: "Haveforeningen", slug: "have" },
  author: { id: 10, name: "Anna", avatar: { small: "", medium: "", large: "" } },
  createdAt: new Date().toISOString(),
} as unknown as V1PostCard;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe("the Efter invitation badge", () => {
  it("is on an invite-only event's card, in words", () => {
    render(<EventCard event={listEvent({ inviteOnly: true })} />);
    expect(screen.getByText("Efter invitation")).toBeInTheDocument();
  });

  it("sits with Offentlig when both apply", () => {
    render(<EventCard event={listEvent({ inviteOnly: true, isPubliclyVisible: true })} />);
    expect(screen.getByText("Offentlig")).toBeInTheDocument();
    expect(screen.getByText("Efter invitation")).toBeInTheDocument();
  });

  it("is not on an ordinary event's card", () => {
    render(<EventCard event={listEvent({ isPubliclyVisible: true })} />);
    expect(screen.queryByText("Efter invitation")).toBeNull();
  });

  it("is on the feed's event card when the event is invite-only, and only then", () => {
    const { unmount } = render(<EventFeedCard post={post} event={feedEvent(true)} />, { wrapper });
    expect(screen.getByText("Efter invitation")).toBeInTheDocument();
    unmount();
    render(<EventFeedCard post={post} event={feedEvent(false)} />, { wrapper });
    expect(screen.queryByText("Efter invitation")).toBeNull();
  });
});
