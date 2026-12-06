import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import BrugerbetingelserPage from "../page";

/** The parts a reader acts on: who runs Theta, how to reach us, and the pages it points to. */
describe("/brugerbetingelser", () => {
  it("names who runs Theta", () => {
    render(<BrugerbetingelserPage />);
    expect(screen.getByText(/Os & Data FMBA \(CVR 45327809\)/)).toBeInTheDocument();
  });

  it("gives a contact address that opens a mail", () => {
    render(<BrugerbetingelserPage />);
    expect(screen.getByRole("link", { name: "admin@theta.dk" })).toHaveAttribute(
      "href",
      "mailto:admin@theta.dk",
    );
  });

  it("links the privacy policy, child safety and account deletion", () => {
    render(<BrugerbetingelserPage />);
    expect(screen.getByRole("link", { name: "Thetas privatlivspolitik" })).toHaveAttribute(
      "href",
      "/privatlivspolitik",
    );
    expect(
      screen.getByRole("link", { name: "Thetas standarder for børnesikkerhed" }),
    ).toHaveAttribute("href", "/boernesikkerhed");
    expect(screen.getByRole("link", { name: "Indstillinger → Konto" })).toHaveAttribute(
      "href",
      "/indstillinger/konto",
    );
  });
});
