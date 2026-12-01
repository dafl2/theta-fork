"use client";

import { useState } from "react";
import { isThetaError } from "@theta/api-client";
import { dataExportDownloadUrl, type DataExportInclude } from "@/lib/api/session";
import { useDataExports, useRequestDataExport } from "@/lib/hooks/useDataExports";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { useLocale, useT } from "@/lib/i18n/client";
import { INTL_TAG, type Locale } from "@/lib/i18n/core";
import m from "@/lib/i18n/messages/cDataExport";

function formatDateTime(date: Date, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_TAG[locale], { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(date);
}

function size(bytes: number | null, locale: Locale): string {
  if (bytes == null) return "";
  const t = m[locale];
  const mb = bytes / 1024 / 1024;
  return mb < 1 ? t.sizeUnder1 : t.sizeMb(mb.toLocaleString(INTL_TAG[locale], { maximumFractionDigits: mb < 10 ? 1 : 0 }));
}

/**
 * "Download dine data" — GDPR art. 15/20 (OSO-693). Choose which files go in
 * (OSO-814), ask, wait for the mail (or on the page), download. Two things are
 * read from the list, not one: the NEWEST export says what is happening now
 * (being built, failed), and the newest READY one is what can be downloaded — a
 * new export only replaces the old file once it is built, so a failed or
 * running one must not hide it.
 */
export function DataExportRow() {
  const locale = useLocale();
  const t = useT(m);
  const exports = useDataExports();
  const request = useRequestDataExport();
  const [include, setInclude] = useState<DataExportInclude>({
    images: true,
    videos: true,
    files: true,
    videoOriginals: false,
  });
  // Unticking videos clears originals too, so ticking videos again never brings back the costly choice unseen.
  const toggle = (key: keyof DataExportInclude) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setInclude((current) => ({
      ...current,
      [key]: e.target.checked,
      ...(key === "videos" && !e.target.checked ? { videoOriginals: false } : {}),
    }));

  const latest = exports.data?.[0];
  const pending = latest?.status === "pending";
  const ready =
    exports.data?.find((e) => e.status === "ready" && e.expiresAt && new Date(e.expiresAt) > new Date()) ?? null;

  const error = request.error;
  const errorMessage = !error
    ? null
    : isThetaError(error, "conflict")
      ? t.conflict
      : t.requestFailed;

  return (
    <div className="py-3 space-y-3">
      <div>
        <p className="text-sm font-medium text-foreground">{t.heading}</p>
        <p className="text-xs text-muted-foreground">
          {t.intro}
        </p>
      </div>

      {!pending && (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-xs font-medium text-muted-foreground">{t.filesLegend}</legend>
          <Checkbox label={t.images} checked={include.images} onChange={toggle("images")} />
          <Checkbox label={t.videos} checked={include.videos} onChange={toggle("videos")} />
          <Checkbox
            className="ml-6"
            label={t.videoOriginals}
            description={t.videoOriginalsHint}
            checked={include.videoOriginals}
            disabled={!include.videos}
            onChange={toggle("videoOriginals")}
          />
          <Checkbox
            label={t.otherFiles}
            description={t.otherFilesHint}
            checked={include.files}
            onChange={toggle("files")}
          />
        </fieldset>
      )}

      {!pending && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => request.mutate(include)}
          disabled={request.isPending || exports.isLoading}
        >
          {request.isPending ? t.requesting : ready ? t.requestNew : t.requestExport}
        </Button>
      )}

      {pending && (
        <p className="text-sm text-muted-foreground" role="status">
          {t.pending}
        </p>
      )}

      {ready && (
        <div className="flex items-center justify-between gap-4 rounded-control bg-surface-2 px-4 py-3">
          <p className="text-sm text-foreground">
            {t.ready(size(ready.filesize, locale), formatDateTime(new Date(ready.expiresAt!), locale))}
          </p>
          <a
            href={dataExportDownloadUrl(ready.id)}
            className="shrink-0 text-sm font-medium text-primary hover:underline"
            download
          >
            {t.download}
          </a>
        </div>
      )}

      {latest?.status === "failed" && !request.isPending && (
        <p className="text-sm text-destructive">{t.failed}</p>
      )}

      {errorMessage && <p className="text-sm text-destructive">{errorMessage}</p>}
    </div>
  );
}
