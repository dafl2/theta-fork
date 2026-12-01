"use client";

import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cFiles";

/**
 * The coloured file-type square a document is drawn with.
 *
 * Lifted out of the document tab when OSO-612 gave a document a page of its
 * own: the tab, that page and (OSO-613) the card a shared link renders as all
 * draw the same file, and a PDF that is red on one surface and grey on another
 * reads as two different things.
 */

const EXTENSION_ICONS: Record<string, { color: string; label: string }> = {
  pdf: { color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", label: "PDF" },
  doc: { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "DOC" },
  docx: { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "DOCX" },
  odt: { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", label: "ODT" },
  ods: { color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", label: "ODS" },
  odp: { color: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400", label: "ODP" },
};

export function ExtensionBadge({
  extension,
  size = "md",
}: {
  extension: string;
  /** `lg` is the document's own page, where the badge is the illustration. */
  size?: "md" | "lg";
}) {
  const t = useT(m);
  const info = EXTENSION_ICONS[extension?.toLowerCase()] ?? {
    color: "bg-muted text-subtle-foreground",
    label: (extension || t.fileFallback).toUpperCase(),
  };
  const box = size === "lg" ? "w-14 h-14 text-sm" : "w-10 h-10 text-xs";
  return (
    <span
      className={`inline-flex items-center justify-center rounded-lg font-bold ${box} ${info.color}`}
    >
      {info.label}
    </span>
  );
}

/** A loose file, beside the folder rows in a "where does it go" list (OSO-1254). */
export function FileIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <polyline points="13 2 13 9 20 9" />
    </svg>
  );
}

/** One level, never a path — the divider a file is filed behind (OSO-587). */
export function FolderIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  );
}
