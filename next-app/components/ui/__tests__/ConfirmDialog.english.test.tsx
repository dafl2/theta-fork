import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { ConfirmDialog } from "../ConfirmDialog";
import { Spinner } from "../Spinner";

describe("ui primitives in English", () => {
  it("defaults the confirm dialog's buttons to English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <ConfirmDialog open title="Delete?" onConfirm={() => {}} onCancel={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("labels the spinner in English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <Spinner />
      </LocaleProvider>,
    );
    expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  });
});
