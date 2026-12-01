import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import BoernesikkerhedPage from "../page";

/**
 * OSO-891. Google Play's child safety standards policy asks the published page
 * for: an explicit ban on CSAE, a way to report, what the app does with CSAM
 * (including reporting it to the authorities), and a named contact. These are
 * those parts, so a reword that drops one fails here rather than in a review.
 */
describe("/boernesikkerhed", () => {
  it("bans child sexual abuse and exploitation, in Danish and in English", () => {
    render(<BoernesikkerhedPage />);
    expect(screen.getByText(/nultolerance over for seksuelt misbrug og udnyttelse af børn/)).toBeInTheDocument();
    expect(screen.getByText(/zero tolerance for child sexual abuse and exploitation \(CSAE\)/)).toBeInTheDocument();
  });

  it("states the minimum age of 18", () => {
    render(<BoernesikkerhedPage />);
    expect(screen.getByText(/fyldt 18 år/)).toBeInTheDocument();
  });

  it("gives a contact address that opens a mail", () => {
    render(<BoernesikkerhedPage />);
    const links = screen.getAllByRole("link", { name: "admin@theta.dk" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute("href", "mailto:admin@theta.dk");
  });

  it("says CSAE is reported to the police", () => {
    render(<BoernesikkerhedPage />);
    expect(screen.getByText(/anmelder vi det til politiet/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "politi.dk" })).toHaveAttribute("href", "https://politi.dk");
  });

  it("does not promise that in-app reports reach Theta — they reach the group's admins (OSO-892)", () => {
    render(<BoernesikkerhedPage />);
    expect(screen.getByText(/Den anmeldelse går til gruppens\s+administratorer/)).toBeInTheDocument();
  });
});
