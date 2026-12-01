import { describe, it, expect } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/i18n/client";
import { PasswordModal } from "../PasswordModal";

describe("PasswordModal in English", () => {
  it("labels the form and says when the passwords differ, in English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <QueryClientProvider client={new QueryClient()}>
          <PasswordModal hasPassword email="a@example.com" onClose={() => {}} />
        </QueryClientProvider>
      </LocaleProvider>,
    );
    expect(screen.getByRole("button", { name: "Change password" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
    fireEvent.change(screen.getByPlaceholderText("At least 10 characters"), {
      target: { value: "abcdefghijk" },
    });
    fireEvent.change(screen.getByPlaceholderText("Repeat new password"), {
      target: { value: "different" },
    });
    expect(screen.getByText("The passwords don't match.")).toBeDefined();
  });
});
