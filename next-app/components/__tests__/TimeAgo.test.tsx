import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { TimeAgo, EditedLabel } from "../TimeAgo";

describe("TimeAgo", () => {
  afterEach(() => vi.useRealTimers());

  it("shows minutes for recent times", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-16T12:30:00Z"));
    render(<TimeAgo date="2026-02-16T12:00:00Z" />);
    expect(screen.getByText("30m")).toBeDefined();
    vi.useRealTimers();
  });

  it("shows hours", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-16T15:00:00Z"));
    render(<TimeAgo date="2026-02-16T12:00:00Z" />);
    expect(screen.getByText("3t")).toBeDefined();
    vi.useRealTimers();
  });

  it("shows days", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-19T12:00:00Z"));
    render(<TimeAgo date="2026-02-16T12:00:00Z" />);
    expect(screen.getByText("3d")).toBeDefined();
    vi.useRealTimers();
  });

  it("shows weeks under two weeks", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
    render(<TimeAgo date="2026-02-16T12:00:00Z" />);
    expect(screen.getByText("1u")).toBeDefined();
    vi.useRealTimers();
  });

  /** OSO-857: past two weeks, the date. */
  it("switches to the date between 13 and 15 days", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-11T12:00:00Z"));
    render(
      <>
        <TimeAgo date="2026-05-29T12:00:00Z" />
        <TimeAgo date="2026-05-27T12:00:00Z" />
      </>,
    );
    expect(screen.getByText("1u")).toBeDefined();
    expect(screen.getByText("27. maj")).toBeDefined();
    vi.useRealTimers();
  });

  it("adds the year only when it is not this one", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-20T12:00:00Z"));
    render(
      <>
        <TimeAgo date="2026-01-02T12:00:00Z" />
        <TimeAgo date="2025-12-28T12:00:00Z" />
      </>,
    );
    expect(screen.getByText("2. januar")).toBeDefined();
    expect(screen.getByText("28. december 2025")).toBeDefined();
    vi.useRealTimers();
  });
});

/**
 * The conditional, not the placement (OSO-592). `PostCard` and `CommentItem`
 * both hand this the raw `editedAt`, so where the label sits is their markup's
 * business and the only thing worth guarding is the one branch: null means an
 * untouched post, and an untouched post must say nothing at all.
 */
describe("EditedLabel", () => {
  it("says the text was edited when editedAt is set", () => {
    render(<EditedLabel at="2026-02-16T12:00:00Z" />);
    expect(screen.getByText("redigeret")).toBeDefined();
  });

  it("renders nothing at all when editedAt is null", () => {
    const { container } = render(<EditedLabel at={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
