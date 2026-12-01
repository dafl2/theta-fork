"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useTabRow } from "@/components/PendingTab";
import { SteadyLabel, TabRow, tabClass } from "@/components/ui/TabRow";
import { MenuRow, SectionHead } from "@/components/ui/MenuRows";
import { useShownPathname } from "@/components/NavigationPendingContext";
import { cn } from "@/components/ui/cn";

/**
 * A SECTION WITH ITS OWN PAGES — the settings, the site's administration —
 * framed one way: on a computer its menu in the side menu's own column, place
 * and rows (`ui/MenuRows`), so a step into the section keeps the menu where
 * the eye already is; on a phone the site's tab row over the page. One frame,
 * so the sections cannot drift apart.
 */
export type SectionItem = {
  href: string;
  label: string;
  icon: ReactNode;
  /** What is waiting on that page (the admin's report queue, OSO-1341). */
  badge?: { count: number; label: string };
};

const isCurrent = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/**
 * The menu on a computer. The section's name is the page's own heading
 * (`h1`); each page under it titles itself with an `h2`.
 */
export function SectionSidebar({ id, heading, items }: { id: string; heading: string; items: SectionItem[] }) {
  // Where a tapped link is going counts already (`NavigationPending`).
  const pathname = useShownPathname();
  // A section's first page is also the address the others sit under
  // (`/admin` and `/admin/feedback`): only the longest match is current.
  const current = longestMatch(pathname, items);
  return (
    // A card, as the side menu is (OSO-957) — only as tall as its rows.
    <nav
      aria-labelledby={id}
      className="w-80 pt-2.5 pb-1.5 px-1.5 bg-surface border border-border rounded-card"
    >
      <SectionHead id={id} title={heading} as="h1" />
      <div className="flex flex-col gap-1">
        {items.map((item) => (
          <MenuRow
            key={item.href}
            href={item.href}
            icon={item.icon}
            label={item.label}
            current={item.href === current}
            hover="hover:bg-muted"
            badge={item.badge}
          />
        ))}
      </div>
    </nav>
  );
}

/** The menu on a phone: the site's tab row; a tap answers at once (`useTabRow`). */
export function SectionMobileNav({ heading, items }: { heading: string; items: SectionItem[] }) {
  const tabRow = useTabRow();
  const current = longestMatch(tabRow.current, items);
  return (
    <>
    {/* The section's name is the page's h1 on a phone too, as the computer's menu
        draws it (hidden there below lg): each page titles itself with an h2. */}
    <h1 className="sr-only">{heading}</h1>
    {/* Three tabs or fewer share the line (Dashboard and Feedback log, half each). */}
    <TabRow label={heading} activeKey={tabRow.current} fill={items.length <= 3}>
      {items.map((item) => {
        const isActive = item.href === current;
        return (
          <Link
            key={item.href}
            href={item.href}
            scroll={false}
            onClick={(e) => tabRow.onTabClick(e, item.href, item.label)}
            data-active={isActive}
            aria-current={isActive ? "page" : undefined}
            className={tabClass(isActive)}
          >
            <SteadyLabel>{item.label}</SteadyLabel>
            {!!item.badge?.count && (
              <>
                <span aria-hidden="true" className="ml-1 tabular-nums">{item.badge.count}</span>
                <span className="sr-only">, {item.badge.label}</span>
              </>
            )}
          </Link>
        );
      })}
    </TabRow>
    </>
  );
}

function longestMatch(path: string, items: SectionItem[]): string | undefined {
  return items
    .filter((item) => isCurrent(path, item.href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

/**
 * The section's frame — its layout's, and what a link into it draws at once
 * (`NavigationPending`). `contentClassName` sets how wide the page may be.
 */
export function SectionFrame({
  id,
  heading,
  items,
  contentClassName = "max-w-3xl",
  children,
}: {
  id: string;
  heading: string;
  items: SectionItem[];
  contentClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-below-header bg-ground">
      <div className="lg:hidden px-4 pt-4">
        <SectionMobileNav heading={heading} items={items} />
      </div>
      <div className="w-full max-w-[1400px] mx-auto flex gap-4 px-4 py-4">
        <div className="hidden lg:block w-80 shrink-0">
          <div className="sticky top-[4.5625rem]">
            <SectionSidebar id={id} heading={heading} items={items} />
          </div>
        </div>
        <div className={cn("flex-1 min-w-0", contentClassName)}>{children}</div>
      </div>
    </div>
  );
}
