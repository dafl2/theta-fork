import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { VerificationBadge } from "../VerificationBadge";

describe("VerificationBadge", () => {
  it("shows the provider's badge text and says who confirmed it", () => {
    render(<VerificationBadge badge={{ text: "Formand · DN Hjørring", provider: { slug: "dn", shortName: "DN" } }} />);
    const chip = screen.getByText("Formand · DN Hjørring");
    expect(chip.closest("[title]")).toHaveAttribute("title", "Bekræftet af DN");
  });

  it("renders nothing without a badge", () => {
    const { container } = render(<VerificationBadge badge={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
