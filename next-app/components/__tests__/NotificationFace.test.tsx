import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Notification } from "@/lib/hooks/useNotifications";
import { NotificationFace } from "../NotificationFace";

/**
 * OSO-1152: a row nobody is named on (a suspension, a rejected post) shows
 * the group it comes from, not a "?" face. The moderator is never shown.
 */
const row = (over: Partial<Notification>) =>
  ({
    actor: null,
    otherActors: [],
    group: { id: 71, slug: "71", name: "Dagens Fugl" },
    groupCoverImageUrl: null,
    ...over,
  }) as unknown as Notification;

describe("NotificationFace", () => {
  it("shows the group's cover when no person is named", () => {
    const { container } = render(<NotificationFace n={row({ groupCoverImageUrl: "/api/v1/media/9/thumb" })} />);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("src", "/api/v1/media/9/thumb");
    expect(img.className).toContain("rounded-lg");
  });

  it("shows the group's initials when it has no cover", () => {
    const { container } = render(<NotificationFace n={row({})} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("DF")).toBeInTheDocument();
  });

  it("keeps the named people's faces on a row whose newest member is anonymous", () => {
    const bo = { id: 3, name: "Bo Friis", avatar: { small: "/bo.png", medium: "", large: "" }, isBot: false };
    render(<NotificationFace n={row({ otherActors: [bo], groupCoverImageUrl: "/api/v1/media/9/thumb" } as Partial<Notification>)} />);
    expect(screen.getByRole("img", { name: "Bo Friis" })).toHaveAttribute("src", "/bo.png");
    expect(screen.queryByText("DF")).toBeNull();
    expect(document.querySelector('img[src="/api/v1/media/9/thumb"]')).toBeNull();
  });

  it("shows the event's square, never a person, on the organisers' answer to a request (invite-only)", () => {
    for (const type of ["event_attendance_approved", "event_attendance_declined"]) {
      const { container, unmount } = render(
        <NotificationFace n={row({ notificationType: type, group: null } as unknown as Partial<Notification>)} />,
      );
      expect(screen.getByTestId("notification-event-face")).toBeInTheDocument();
      expect(container.querySelector("img")).toBeNull();
      expect(screen.queryByText("?")).toBeNull();
      unmount();
    }
  });

  it("shows the requester on a request to attend", () => {
    const actor = { id: 4, name: "Ada Lund", avatar: { small: "/ada.png", medium: "", large: "" }, isBot: false };
    render(<NotificationFace n={row({ notificationType: "event_attendance_requested", actor } as unknown as Partial<Notification>)} />);
    expect(screen.getByRole("img", { name: "Ada Lund" })).toHaveAttribute("src", "/ada.png");
    expect(screen.queryByTestId("notification-event-face")).toBeNull();
  });

  // OSO-1590: what was reacted with sits by the faces, newest first, three at most.
  it("shows the reacted emojis by the faces, a custom one as its picture", () => {
    const telli = { id: 5, name: "Telli", avatar: { small: "/telli.png", medium: "", large: "" }, isBot: false };
    const lisa = { id: 6, name: "Lisa", avatar: { small: "/lisa.png", medium: "", large: "" }, isBot: false };
    const reactionEmojis = [
      { emoji: "⚡", url: null },
      { emoji: "fest", url: "/api/v1/media/7/full" },
      { emoji: "👍", url: null },
      { emoji: "🎉", url: null },
    ];
    render(<NotificationFace n={row({ actor: telli, otherActors: [lisa], reactionEmojis } as unknown as Partial<Notification>)} />);
    const imgs = [...screen.getByTestId("notification-reactions").querySelectorAll("img")];
    expect(imgs.map((i) => i.getAttribute("alt"))).toEqual(["⚡", ":fest:", "👍"]);
    expect(imgs[1]).toHaveAttribute("src", "/api/v1/media/7/full");
    // The faces are still there.
    expect(screen.getByRole("img", { name: "Telli" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Lisa" })).toBeInTheDocument();
  });

  it("leaves out a custom emoji whose picture does not load, never its shortcode", () => {
    const actor = { id: 4, name: "Ada Lund", avatar: { small: "/ada.png", medium: "", large: "" }, isBot: false };
    const reactionEmojis = [
      { emoji: "en_meget_lang_shortcode", url: "/api/v1/media/8/full" },
      { emoji: "👍", url: null },
    ];
    render(<NotificationFace n={row({ actor, reactionEmojis } as unknown as Partial<Notification>)} />);
    const cluster = screen.getByTestId("notification-reactions");
    fireEvent.error(cluster.querySelector('img[src="/api/v1/media/8/full"]')!);
    expect(cluster.children).toHaveLength(1);
    expect(cluster).not.toHaveTextContent("en_meget_lang_shortcode");
    expect(cluster.querySelector("img")).toHaveAttribute("alt", "👍");
  });

  it("draws no cluster on a row without reacted emojis (another type, an older server, all taken back)", () => {
    const actor = { id: 4, name: "Ada Lund", avatar: { small: "/ada.png", medium: "", large: "" }, isBot: false };
    for (const reactionEmojis of [undefined, []]) {
      const { unmount } = render(<NotificationFace n={row({ actor, reactionEmojis } as unknown as Partial<Notification>)} />);
      expect(screen.queryByTestId("notification-reactions")).toBeNull();
      unmount();
    }
  });

  it("shows the person when there is one", () => {
    const actor = { id: 2, name: "Anna Holm", avatar: { small: "/anna.png", medium: "", large: "" }, isBot: false };
    render(<NotificationFace n={row({ actor, groupCoverImageUrl: "/api/v1/media/9/thumb" } as Partial<Notification>)} />);
    expect(screen.getByRole("img", { name: "Anna Holm" })).toHaveAttribute("src", "/anna.png");
  });
});
