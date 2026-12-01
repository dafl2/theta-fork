import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PasswordModal } from "../PasswordModal";

/**
 * Skift adgangskode, and its other mode (OSO-1081): an account with no
 * password chooses one, proving it is the owner with a code mailed to its own
 * address. The session alone must not be enough.
 */

const changePassword = vi.fn();
const requestAccountCode = vi.fn();
vi.mock("@/lib/api/session", () => ({
  changePassword: (proof: unknown, next: string) => changePassword(proof, next),
  requestAccountCode: () => requestAccountCode(),
}));

function renderModal(hasPassword: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PasswordModal hasPassword={hasPassword} email="bruger@example.com" onClose={() => {}} />
    </QueryClientProvider>,
  );
}

const type = (placeholder: string, value: string) =>
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  changePassword.mockResolvedValue(undefined);
  requestAccountCode.mockResolvedValue(undefined);
});

describe("PasswordModal", () => {
  it("with a password: asks for the current one and sends it", async () => {
    renderModal(true);
    expect(screen.getByRole("heading", { name: "Skift adgangskode" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send kode" })).toBeNull();
    type("Mindst 10 tegn", "ny-kode-1234");
    type("Gentag ny adgangskode", "ny-kode-1234");
    const submit = screen.getByRole("button", { name: "Skift adgangskode" });
    expect(submit).toBeDisabled();
    type("Din nuværende adgangskode", "gammel");
    fireEvent.click(submit);
    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith({ currentPassword: "gammel" }, "ny-kode-1234"),
    );
    expect(await screen.findByText(/Adgangskoden er ændret/)).toBeInTheDocument();
  });

  it("without a password: chooses one only with a code from the mail", async () => {
    renderModal(false);
    expect(screen.getByRole("heading", { name: "Vælg en adgangskode" })).toBeInTheDocument();
    expect(screen.getByText(/Du logger ind med et link på mail/)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Din nuværende adgangskode")).toBeNull();

    type("Mindst 10 tegn", "ny-kode-1234");
    type("Gentag ny adgangskode", "ny-kode-1234");
    const submit = screen.getByRole("button", { name: "Vælg en adgangskode" });
    // The session alone is not enough.
    expect(submit).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Send kode" }));
    expect(await screen.findByText("Vi har sendt en kode til bruger@example.com.")).toBeInTheDocument();
    expect(requestAccountCode).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("Kode fra mailen"), { target: { value: "123456" } });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith({ emailCode: "123456" }, "ny-kode-1234"),
    );
    expect(await screen.findByText(/Din adgangskode er valgt/)).toBeInTheDocument();
  });
});
