import { INTL_TAG, type Locale } from "@/lib/i18n/core";
import m from "@/lib/i18n/messages/about";

type T = (typeof m)["da"];

/**
 * One line of /om's version card, drawn by the page (Frontend, Backend) and by
 * `AppVersionRow` in the browser (App). No hooks, so both can use it.
 */

// Display version as major.minor.commit, e.g. "0.8.f42115f".
// The patch number from package.json is dropped in favour of the build commit.
export function formatVersion(
  version: string | null,
  commit: string | null,
  t: T,
): string {
  if (!version) return t.unknown;
  const [major, minor] = version.split(".");
  if (!commit) return `${major}.${minor}`;
  return `${major}.${minor}.${commit}`;
}

function formatBuildDate(value: string | null | undefined, locale: Locale): string {
  const t = m[locale];
  if (!value) return t.unknown;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t.unknown;
  return date.toLocaleString(INTL_TAG[locale], {
    dateStyle: "long",
    timeStyle: "short",
  });
}

export function VersionRow({
  label,
  value,
  builtAt,
  locale,
  className = "",
}: {
  label: string;
  value: string;
  builtAt: string | null;
  locale: Locale;
  className?: string;
}) {
  const t = m[locale];
  return (
    <div className={`flex items-center justify-between gap-2 text-xs ${className}`}>
      <span className="text-muted-foreground">{label}</span>
      <span
        className="font-mono text-foreground truncate"
        title={t.builtAt(formatBuildDate(builtAt, locale))}
      >
        {value}
      </span>
    </div>
  );
}
