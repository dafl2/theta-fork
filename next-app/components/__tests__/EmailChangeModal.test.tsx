import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError } from "@theta/api-client";
import { EmailChangeModal } from "../EmailChangeModal";
import { meKey } from "@/lib/hooks/useCurrentUser";

/**
 * "Skift e-mailadresse" (OSO-902): the address, then the code from the new
 * address — and the server's sentence when the confirm refuses, since that
 * is the only place a taken address is said. Since OSO-1081 the ask carries
 * the current owner's proof: the password, or a code to the current address.
 */

const requestEmailChange = vi.fn();
const confirmEmailChange = vi.fn();
const requestAccountCode = vi.fn();
vi.mock("@/lib/api/session", () => ({
  requestEmailChange: (email: string, proof: unknown) => requestEmailChange(email, proof),
  confirmEmailChange: (code: string) => confirmEmailChange(code),
  requestAccountCode: () => requestAccountCode(),
}));

function renderModal(hasPassword = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EmailChangeModal hasPassword={hasPassword} email="gammel@example.dk" onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  return client;
}

async function sendCode() {
  fireEvent.change(screen.getByLabelText("Ny e-mailadresse"), { target: { value: " ny@example.dk " } });
  const send = screen.getByRole("button", { name: "Send kode" });
  // No proof of the current owner, no ask.
  expect(send).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Din adgangskode"), { target: { value: "hemmelig" } });
  fireEvent.click(send);
  expect(await screen.findByText("Vi har sendt en kode til ny@example.dk.")).toBeInTheDocument();
}

beforeEach(() => {
  vi.clearAllMocks();
  requestEmailChange.mockResolvedValue(undefined);
});

describe("EmailChangeModal", () => {
  it("sends the code to the new address, then confirms and splices the new Me", async () => {
    const me = { id: 7, email: "ny@example.dk" };
    confirmEmailChange.mockResolvedValue(me);
    const client = renderModal();

    await sendCode();
    expect(requestEmailChange).toHaveBeenCalledWith("ny@example.dk", { currentPassword: "hemmelig" });
    fireEvent.change(screen.getByLabelText("Kode"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Skift adresse" }));

    expect(await screen.findByText("Din e-mailadresse er skiftet.")).toBeInTheDocument();
    expect(confirmEmailChange).toHaveBeenCalledWith("123456");
    expect(client.getQueryData(meKey)).toEqual(me);
  });

  it("shows the server's sentence when the confirm refuses", async () => {
    confirmEmailChange.mockRejectedValue(
      new ThetaError({ code: "conflict", status: 409, message: "Der findes allerede en konto med denne e-mailadresse." }),
    );
    renderModal();

    await sendCode();
    fireEvent.change(screen.getByLabelText("Kode"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Skift adresse" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Der findes allerede en konto med denne e-mailadresse."),
    );
    expect(screen.queryByText("Din e-mailadresse er skiftet.")).toBeNull();
  });

  it("without a password: proves the owner with a code to the CURRENT address first", async () => {
    requestAccountCode.mockResolvedValue(undefined);
    renderModal(false);
    expect(screen.queryByLabelText("Din adgangskode")).toBeNull();
    fireEvent.change(screen.getByLabelText("Ny e-mailadresse"), { target: { value: "ny@example.dk" } });
    const send = screen.getByRole("button", { name: "Send kode" });
    expect(send).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Send kode til min nuværende adresse" }));
    expect(await screen.findByText("Vi har sendt en kode til gammel@example.dk.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Kode fra mailen"), { target: { value: "654321" } });
    fireEvent.click(send);

    expect(await screen.findByText("Vi har sendt en kode til ny@example.dk.")).toBeInTheDocument();
    expect(requestEmailChange).toHaveBeenCalledWith("ny@example.dk", { emailCode: "654321" });
  });

  it("shows the server's sentence for a missing or wrong proof", async () => {
    requestEmailChange.mockRejectedValue(
      new ThetaError({
        code: "validationFailed",
        status: 422,
        message: "Den nuværende adgangskode er forkert.",
        fields: [{ path: "currentPassword", code: "validationFailed", message: "Den nuværende adgangskode er forkert." }],
      }),
    );
    renderModal();
    fireEvent.change(screen.getByLabelText("Ny e-mailadresse"), { target: { value: "ny@example.dk" } });
    fireEvent.change(screen.getByLabelText("Din adgangskode"), { target: { value: "forkert" } });
    fireEvent.click(screen.getByRole("button", { name: "Send kode" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Den nuværende adgangskode er forkert."),
    );
  });
});
