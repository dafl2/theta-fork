import { describe, it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ConversationMark, DmBadge } from "../DmSignal";

afterEach(cleanup);

describe("ConversationMark", () => {
  it("draws the filled dot for an unread conversation", () => {
    render(<ConversationMark unread />);
    expect(screen.getByLabelText("Ulæste beskeder").className).toContain("bg-blue-500");
  });

  it("draws nothing at all when the row is settled", () => {
    const { container } = render(<ConversationMark unread={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("DmBadge", () => {
  it("counts conversations, and caps the label rather than the count", () => {
    render(<DmBadge count={120} />);
    expect(screen.getByText("99+")).toBeInTheDocument();
  });

  it("is empty when there is nothing to count", () => {
    const { container } = render(<DmBadge count={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});
