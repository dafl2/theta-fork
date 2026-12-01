import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { TimeAgo, EditedLabel } from "../TimeAgo";
import { VideoPlayer } from "../VideoPlayer";

function inEnglish(ui: React.ReactNode) {
  return render(
    <LocaleProvider locale="en" enabled>
      {ui}
    </LocaleProvider>,
  );
}

describe("TimeAgo in English", () => {
  it("abbreviates hours and weeks the English way, and dates past two weeks", () => {
    vi.useFakeTimers({ now: new Date("2026-09-25T12:00:00Z") });
    try {
      inEnglish(
        <>
          <TimeAgo date="2026-09-25T09:00:00Z" />
          <TimeAgo date="2026-09-15T12:00:00Z" />
          <TimeAgo date="2026-05-28T12:00:00Z" />
          <EditedLabel at="2026-09-25T11:00:00Z" />
        </>,
      );
      expect(screen.getByText("3h")).toBeDefined();
      expect(screen.getByText("1w")).toBeDefined();
      expect(screen.getByText("28 May")).toBeDefined();
      expect(screen.getByText("edited")).toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("VideoPlayer in English", () => {
  it("says a failed transcode failed, and offers the removal, in English", () => {
    inEnglish(<VideoPlayer src={null} status="failed" onRemove={() => {}} />);
    expect(screen.getByText("The video couldn't be processed")).toBeDefined();
    expect(screen.getByRole("button", { name: "Remove video" })).toBeDefined();
  });
});
