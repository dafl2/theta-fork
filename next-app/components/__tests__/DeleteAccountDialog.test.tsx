import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError } from "@theta/api-client";
import { DeleteAccountDialog } from "../DeleteAccountDialog";
import type { AccountDeletionPreview } from "@/lib/api/session";

/**
 * "Slet konto" (OSO-692). The dialog is the only warning before an
 * irreversible delete, so what it SAYS is under test: the counts, the groups
 * that block it, the password error — and that success leaves the member
 * signed out on the front page.
 */

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, refresh, push: vi.fn() }),
}));

const fetchAccountDeletionPreview = vi.fn();
const deleteAccount = vi.fn();
const requestAccountCode = vi.fn();
vi.mock("@/lib/api/session", () => ({
  fetchAccountDeletionPreview: () => fetchAccountDeletionPreview(),
  deleteAccount: (proof: unknown) => deleteAccount(proof),
  requestAccountCode: () => requestAccountCode(),
}));

const PREVIEW: AccountDeletionPreview = {
  posts: 12,
  messages: 3,
  documents: 2,
  events: 1,
  soleAdminGroups: [],
  lastSiteAdmin: false,
};

function renderDialog({ hasPassword = true } = {}) {
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DeleteAccountDialog hasPassword={hasPassword} email="bruger@example.com" onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchAccountDeletionPreview.mockResolvedValue(PREVIEW);
});

describe("DeleteAccountDialog", () => {
  it("warns with the counts and deletes on the password, then leaves for the front page", async () => {
    deleteAccount.mockResolvedValue(undefined);
    renderDialog();

    expect(await screen.findByText(/Dine 12 opslag og kommentarer og 3 beskeder/)).toBeInTheDocument();
    expect(screen.getByText(/Dine 2 dokumenter og 1 begivenheder/)).toBeInTheDocument();

    const submit = screen.getByRole("button", { name: "Slet min konto" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Bekræft med din adgangskode"), {
      target: { value: "hemmelig" },
    });
    fireEvent.click(submit);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(deleteAccount).toHaveBeenCalledWith({ currentPassword: "hemmelig" });
    expect(requestAccountCode).not.toHaveBeenCalled();
  });

  /** OSO-1081: an event sign-up's account has no password, so a code by mail confirms. */
  it("without a password: sends a code to the address, then deletes on it", async () => {
    requestAccountCode.mockResolvedValue(undefined);
    deleteAccount.mockResolvedValue(undefined);
    renderDialog({ hasPassword: false });

    expect(await screen.findByText(/en kode, som vi sender til bruger@example.com/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Bekræft med din adgangskode")).toBeNull();
    expect(screen.getByRole("button", { name: "Slet min konto" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Send kode" }));
    expect(await screen.findByText("Vi har sendt en kode til bruger@example.com.")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Slet min konto" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Kode fra mailen"), { target: { value: " 123456 " } });
    fireEvent.click(submit);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(deleteAccount).toHaveBeenCalledWith({ emailCode: "123456" });
  });

  it("without a password: shows the server's word for a wrong code, and sends again", async () => {
    requestAccountCode.mockResolvedValue(undefined);
    deleteAccount.mockRejectedValue(
      new ThetaError({
        code: "validationFailed",
        message: "x",
        status: 422,
        fields: [{ path: "emailCode", code: "validationFailed", message: "Koden er forkert eller udløbet." }],
      }),
    );
    renderDialog({ hasPassword: false });

    await screen.findByText(/en kode, som vi sender til/);
    fireEvent.click(screen.getByRole("button", { name: "Send kode" }));
    fireEvent.change(await screen.findByLabelText("Kode fra mailen"), { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Slet min konto" }));
    expect(await screen.findByText("Koden er forkert eller udløbet.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send igen" }));
    await waitFor(() => expect(requestAccountCode).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Koden er forkert eller udløbet.")).toBeNull());
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the server's word for a wrong password", async () => {
    deleteAccount.mockRejectedValue(
      new ThetaError({
        code: "validationFailed",
        message: "x",
        status: 422,
        fields: [
          {
            path: "currentPassword",
            code: "validationFailed",
            message: "Den nuværende adgangskode er forkert.",
          },
        ],
      }),
    );
    renderDialog();

    fireEvent.change(await screen.findByLabelText("Bekræft med din adgangskode"), {
      target: { value: "forkert" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Slet min konto" }));

    expect(await screen.findByText("Den nuværende adgangskode er forkert.")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("refuses up front when the member is a group's only admin, naming the group", async () => {
    fetchAccountDeletionPreview.mockResolvedValue({
      ...PREVIEW,
      soleAdminGroups: [{ id: 4, name: "Havelauget", slug: "havelauget" }],
    });
    renderDialog();

    expect(await screen.findByText("Du kan ikke slette din konto endnu.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Havelauget" })).toHaveAttribute(
      "href",
      "/grupper/havelauget",
    );
    expect(screen.queryByRole("button", { name: "Slet min konto" })).toBeNull();
    expect(screen.queryByLabelText("Bekræft med din adgangskode")).toBeNull();
  });

  it("refuses the last site admin", async () => {
    fetchAccountDeletionPreview.mockResolvedValue({ ...PREVIEW, lastSiteAdmin: true });
    renderDialog();

    expect(await screen.findByText(/sidste administrator af Theta/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Slet min konto" })).toBeNull();
  });
});
