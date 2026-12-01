import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AddToCalendarButton } from "../AddToCalendarButton";

/**
 * The formatting is `lib/ics.ts`'s and is tested there. What is pinned HERE is
 * the browser half: that a click actually hands the reader a file, that the
 * file is named after the event, and that the object URL is released — a leak
 * that holds the whole blob for the life of the document.
 */

const EVENT = {
  id: 8,
  title: "Fællesspisning",
  description: "Vi spiser sammen",
  location: "Nørrebrogade 1",
  startsAt: "2026-09-12T15:00:00.000Z",
  endsAt: "2026-09-12T18:30:00.000Z",
};

let created: string[];
let revoked: string[];

beforeEach(() => {
  vi.useFakeTimers();
  created = [];
  revoked = [];
  // jsdom implements neither.
  URL.createObjectURL = vi.fn(() => {
    const url = `blob:theta/${created.length}`;
    created.push(url);
    return url;
  });
  URL.revokeObjectURL = vi.fn((url: string) => void revoked.push(url));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("AddToCalendarButton", () => {
  it("downloads a .ics named after the event, and releases the blob", () => {
    render(<AddToCalendarButton event={EVENT} />);

    let downloaded: { download: string; href: string } | null = null;
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      downloaded = { download: this.download, href: this.href };
    };

    try {
      fireEvent.click(screen.getByText("Tilføj til kalender"));
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }

    expect(downloaded).not.toBeNull();
    expect(downloaded!.download).toBe("faellesspisning.ics");
    expect(downloaded!.href).toBe(created[0]);

    // The anchor is a means, not a fixture: it must not be left in the page.
    expect(document.querySelector("a[download]")).toBeNull();

    // Revoked on the next tick — not before the browser has read it.
    expect(revoked).toEqual([]);
    vi.runAllTimers();
    expect(revoked).toEqual([created[0]]);
  });

  it("builds the calendar file from a blob of the right type", () => {
    render(<AddToCalendarButton event={EVENT} />);

    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    try {
      fireEvent.click(screen.getByText("Tilføj til kalender"));
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }

    const blob = (URL.createObjectURL as unknown as ReturnType<typeof vi.fn>)
      .mock.calls[0][0] as Blob;
    expect(blob.type).toBe("text/calendar;charset=utf-8");
  });
});
