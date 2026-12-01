import { cn } from "./cn";
import type { ReactNode } from "react";

/**
 * THE TOP OF A FULL PAGE — title on the left, at most one text action on the
 * right. Notifikationer's row, shared so Beskeder and Admin Dashboard stop
 * drawing their own: they had drifted to a smaller title, a 24px top, a
 * framed button and an icon, all for the same job.
 *
 * The 16px ABOVE the row is the page's own padding (`p-4` on the page's
 * container); the 16px BELOW is this row's `mb-4`.
 */
export function PageHeader({
  title,
  children,
  className,
  titleClassName,
  as: Heading = "h1",
}: {
  title: ReactNode;
  /** `h2` under a section's own `h1` — the site administration's menu (WCAG 1.3.1). */
  as?: "h1" | "h2";
  children?: ReactNode;
  className?: string;
  titleClassName?: string;
}) {
  return (
    // Wraps: at a larger text size (OSO-1243) the title and its action no longer share a phone's line.
    <div className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-4", className)}>
      <Heading className={cn("min-w-0 text-2xl font-bold text-foreground", titleClassName)}>{title}</Heading>
      {children}
    </div>
  );
}

/** The one action a page top carries, styled as Notifikationer's
 *  "Marker alle som læst": a plain purple text link or button. */
export const PAGE_HEADER_ACTION_CLASS =
  "shrink-0 whitespace-nowrap text-sm text-primary hover:text-violet-800 dark:hover:text-violet-300 transition-colors";

/**
 * A create page's title (Opret gruppe, Opret begivenhed) as `titleClassName`:
 * on a phone as Notifikationer's, beside the menu sized as a group's admin
 * pages' titles; in the app the native header names the page. Its header
 * then takes `native:mb-0`, as nothing of it shows there.
 */
export const CREATE_PAGE_TITLE = "lg:text-xl native:sr-only";
