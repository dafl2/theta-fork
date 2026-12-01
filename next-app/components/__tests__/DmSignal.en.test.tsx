import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { ConversationMark, DmBadge } from "../DmSignal";

function renderEn(ui: React.ReactElement) {
  return render(
    <LocaleProvider locale="en" enabled>
      {ui}
    </LocaleProvider>,
  );
}

describe("DmSignal in English", () => {
  it("names the unread dot", () => {
    renderEn(<ConversationMark unread />);
    expect(screen.getByLabelText("Unread messages")).toBeInTheDocument();
  });

  it("counts unread conversations with an English plural", () => {
    renderEn(<DmBadge count={1} />);
    expect(screen.getByLabelText("1 unread conversation")).toBeInTheDocument();
  });
});
