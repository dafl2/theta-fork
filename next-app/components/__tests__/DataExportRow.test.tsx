import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError } from "@theta/api-client";
import { DataExportRow } from "../DataExportRow";
import type { DataExport } from "@/lib/api/session";

/**
 * "Download dine data" (OSO-693): choose the files (OSO-814), ask, wait,
 * download — and the two refusals a member can meet, one already running and
 * one that failed.
 */

const fetchDataExports = vi.fn();
const requestDataExport = vi.fn();
vi.mock("@/lib/api/session", () => ({
  fetchDataExports: () => fetchDataExports(),
  requestDataExport: (include: unknown) => requestDataExport(include),
  dataExportDownloadUrl: (id: number) => `/api/v1/me/data-exports/${id}/download`,
}));

const id = (n: number) => n as DataExport["id"];

const exportOf = (over: Partial<DataExport>): DataExport => ({
  id: id(7),
  status: "pending",
  filesize: null,
  requestedAt: new Date().toISOString(),
  completedAt: null,
  expiresAt: null,
  ...over,
});

function renderRow() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DataExportRow />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchDataExports.mockReset();
  requestDataExport.mockReset();
});

describe("DataExportRow", () => {
  it("orders an export and then says it is being built", async () => {
    fetchDataExports.mockResolvedValueOnce([]).mockResolvedValue([exportOf({ status: "pending" })]);
    requestDataExport.mockResolvedValue(exportOf({ status: "pending" }));
    renderRow();

    const order = await screen.findByRole("button", { name: "Bestil eksport" });
    await waitFor(() => expect(order).toBeEnabled());
    fireEvent.click(order);
    await waitFor(() => expect(requestDataExport).toHaveBeenCalledTimes(1));
    // Every file by default, videos as they play on Theta.
    expect(requestDataExport).toHaveBeenCalledWith({ images: true, videos: true, files: true, videoOriginals: false });
    expect(await screen.findByRole("status")).toHaveTextContent("Vi samler dine data");
    expect(screen.queryByRole("button", { name: /Bestil/ })).toBeNull();
  });

  it("sends the files the member chose, and originals only with videos", async () => {
    fetchDataExports.mockResolvedValue([]);
    requestDataExport.mockResolvedValue(exportOf({ status: "pending" }));
    renderRow();
    const order = await screen.findByRole("button", { name: "Bestil eksport" });
    await waitFor(() => expect(order).toBeEnabled());

    const originals = screen.getByRole("checkbox", { name: /Originale videoer/ });
    expect(originals).not.toBeChecked();
    expect(originals).toHaveAccessibleDescription(/flere GB/);
    fireEvent.click(originals);
    fireEvent.click(screen.getByRole("checkbox", { name: "Billeder" }));
    fireEvent.click(order);
    await waitFor(() =>
      expect(requestDataExport).toHaveBeenLastCalledWith({ images: false, videos: true, files: true, videoOriginals: true }),
    );

    // Without videos there is nothing to have the originals of — and ticking
    // videos again does not quietly bring the originals back.
    const videos = screen.getByRole("checkbox", { name: "Videoer" });
    fireEvent.click(videos);
    expect(originals).toBeDisabled();
    expect(originals).not.toBeChecked();
    fireEvent.click(videos);
    expect(originals).toBeEnabled();
    expect(originals).not.toBeChecked();
  });

  it("offers the file while it is ready, with its size and last day", async () => {
    fetchDataExports.mockResolvedValue([
      exportOf({
        status: "ready",
        filesize: 25 * 1024 * 1024,
        completedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
      }),
    ]);
    renderRow();

    const link = await screen.findByRole("link", { name: "Hent zip-fil" });
    expect(link).toHaveAttribute("href", "/api/v1/me/data-exports/7/download");
    expect(screen.getByText(/Din eksport er klar \(25 MB\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bestil ny" })).toBeInTheDocument();
  });

  it("keeps offering the older file while a new one is built or after it failed", async () => {
    fetchDataExports.mockResolvedValue([
      exportOf({ id: id(9), status: "failed" }),
      exportOf({ id: id(8), status: "ready", filesize: 1024, expiresAt: new Date(Date.now() + 86_400_000).toISOString() }),
    ]);
    renderRow();
    expect(await screen.findByRole("link", { name: "Hent zip-fil" })).toHaveAttribute(
      "href",
      "/api/v1/me/data-exports/8/download",
    );
    expect(screen.getByText(/seneste eksport mislykkedes/)).toBeInTheDocument();
  });

  it("does not offer an export past its last day", async () => {
    fetchDataExports.mockResolvedValue([
      exportOf({ status: "ready", expiresAt: new Date(Date.now() - 1000).toISOString() }),
    ]);
    renderRow();
    expect(await screen.findByRole("button", { name: "Bestil eksport" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Hent zip-fil" })).toBeNull();
  });

  it("says so when the last one failed, and when one is already running", async () => {
    fetchDataExports.mockResolvedValue([exportOf({ status: "failed" })]);
    requestDataExport.mockRejectedValue(new ThetaError({ code: "conflict", message: "x", status: 409 }));
    renderRow();

    expect(await screen.findByText(/seneste eksport mislykkedes/)).toBeInTheDocument();
    const order = screen.getByRole("button", { name: "Bestil eksport" });
    await waitFor(() => expect(order).toBeEnabled());
    fireEvent.click(order);
    expect(await screen.findByText(/allerede bestilt en eksport/)).toBeInTheDocument();
  });
});
