import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { JoinRequirement } from "@theta/api-client";
import { VerificationRequirementBanner } from "../VerificationRequirementBanner";

/**
 * Contracts §6 / demo step 8: a group that requires a membership shows the
 * PROVIDER's way in instead of "Bliv medlem". The words are generic; the
 * organisation and its two buttons come from the API.
 */
const requirement: JoinRequirement = {
  provider: {
    slug: "dn",
    name: "Danmarks Naturfredningsforening",
    shortName: "DN",
    verifyLabel: "Bekræft DN-medlemskab",
    signupLabel: "Bliv medlem af DN",
  },
  satisfied: false,
};

describe("VerificationRequirementBanner", () => {
  it("names the organisation and offers its two buttons, each coming back to the group", () => {
    render(<VerificationRequirementBanner requirement={requirement} returnTo="/grupper/42" />);

    expect(
      screen.getByRole("heading", { name: "Denne gruppe kræver DN-medlemskab" }),
    ).toBeInTheDocument();

    const verify = screen.getByRole("link", { name: "Bekræft DN-medlemskab" });
    expect(verify).toHaveAttribute("href", "/api/v1/me/verifications/dn/start?returnTo=%2Fgrupper%2F42");

    const signup = screen.getByRole("link", { name: "Bliv medlem af DN" });
    expect(signup).toHaveAttribute(
      "href",
      "/api/v1/me/verifications/dn/start?returnTo=%2Fgrupper%2F42&signup=1",
    );
  });

  it("offers only the verify button when the provider has no sign-up", () => {
    render(
      <VerificationRequirementBanner
        requirement={{ ...requirement, provider: { ...requirement.provider, signupLabel: null } }}
        returnTo="/grupper/42"
      />,
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});
