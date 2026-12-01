import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import PrivatlivspolitikPage from "../page";

/**
 * OSO-698. Art. 13 GDPR names what a privacy policy must carry; these are the
 * parts a reader acts on — who is responsible, how to reach them, and where to
 * complain — so a reword that drops one fails here rather than in an audit.
 */
describe("/privatlivspolitik", () => {
  it("names the data controller", () => {
    render(<PrivatlivspolitikPage />);
    expect(screen.getAllByText(/Os & Data FMBA/).length).toBeGreaterThan(0);
    expect(screen.getByText(/CVR 45327809/)).toBeInTheDocument();
  });

  it("gives a contact address that opens a mail", () => {
    render(<PrivatlivspolitikPage />);
    for (const link of screen.getAllByRole("link", { name: "admin@theta.dk" })) {
      expect(link).toHaveAttribute("href", "mailto:admin@theta.dk");
    }
  });

  it("points to self-service account deletion rather than a mail (OSO-692)", () => {
    render(<PrivatlivspolitikPage />);
    expect(screen.getByRole("link", { name: /Indstillinger → Konto/ })).toHaveAttribute(
      "href",
      "/indstillinger/konto",
    );
  });

  it("says where to complain", () => {
    render(<PrivatlivspolitikPage />);
    expect(screen.getByRole("link", { name: "datatilsynet.dk" })).toHaveAttribute(
      "href",
      "https://www.datatilsynet.dk",
    );
  });

  it("names every processor the text promises a DPA with", () => {
    render(<PrivatlivspolitikPage />);
    for (const name of [/BunnyWay/, /Sentry/, /Resend/, /Idura/, /Berget AI/, /Linear/, /Hetzner/, /Expo/]) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
  });
  it("says what is kept of a login and how long feedback is kept", () => {
    const { container } = render(<PrivatlivspolitikPage />);
    const text = container.textContent ?? "";
    expect(text).toMatch(/IP-adresse uden det sidste led/);
    expect(text).toMatch(/browsertype og styresystem/);
    expect(text).toMatch(/Feedback: 180 dage efter/);
    // The copy sent to Linear is not purged by Theta — the text must not
    // promise that it is.
    expect(text).toMatch(/sendt den videre til Linear, ligger den dér/);
  });
  it("says bot logs are kept 90 days (OSO-701, BOT_TRACE_RETENTION_DAYS)", () => {
    const { container } = render(<PrivatlivspolitikPage />);
    const text = container.textContent ?? "";
    expect(text).toMatch(/Logs over samtaler med gruppebots: 90 dage/);
    expect(text).not.toMatch(/sletning er planlagt/);
  });
  it("says DMs are encrypted at rest, and what the server can still read", () => {
    const { container } = render(<PrivatlivspolitikPage />);
    const text = container.textContent ?? "";
    expect(text).toMatch(/krypteret i databasen og i vores backups/);
    expect(text).toMatch(/første 100\s+tegn/);
    // DM encryption's limit: a backup copy stays readable until it expires, so
    // the text may promise nothing sooner than the last pre-encryption backup.
    expect(text).toMatch(/fuldt ud fra den\s+13\. november 2026/);
  });
});
