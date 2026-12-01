"use client";

import { use, useEffect, useId } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useTitle } from "@/lib/hooks/useTitle";
import { useAdminSections, type AdminSection, type NavItem } from "@/components/GroupAdminSidebar";
import { AdminPage } from "@/components/GroupAdminFrame";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroupAdmin";

/**
 * THE GROUP'S ADMINISTRATION, ONE PAGE THAT LISTS IT (OSO-1167).
 *
 * Every admin page with a line about what it is for, in the side menu's four
 * sections, and what is waiting behind each — so an admin who opens
 * "Administration" sees where things are and what needs them before choosing,
 * instead of landing on whichever page happened to be first. A moderator sees
 * only the sections they can open (`adminSectionsFor`).
 *
 * On a computer a grid of tiles beside the side menu; on a phone the same
 * links as a list, which is also the way between the admin pages there: each
 * one leads back here (`GroupLayoutClient`). Drawn from the group document
 * alone, so it costs no request of its own.
 */
export default function AdminOverviewPage({ params }: { params: Promise<{ slug: string }> }) {
  const t = useT(m);
  const { slug } = use(params);
  const { data: group, isLoading } = useV1Group(slug);
  const sections = useAdminSections(slug, group);
  const router = useRouter();
  useTitle(group ? t.overviewTitle(group.name) : undefined);

  // `can.moderate`, the predicate every admin route enforces (D11).
  const isAdmin = group?.can.moderate ?? false;

  useEffect(() => {
    if (!isLoading && group && !isAdmin) {
      router.replace(`/grupper/${slug}`);
    }
  }, [isLoading, group, isAdmin, router, slug]);

  // The title over the sections, as every admin page has it (`AdminPage`).
  return (
    <AdminPage title={t.administration} ready={!!group && isAdmin}>
      <div className="space-y-5 lg:bg-surface lg:border lg:border-border lg:rounded-card lg:p-6">
        {sections.map((section) => (
          <OverviewSection key={section.title} slug={slug} section={section} />
        ))}
      </div>
    </AdminPage>
  );
}

function OverviewSection({ slug, section }: { slug: string; section: AdminSection }) {
  const t = useT(m);
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 px-1 lg:px-0 text-xs font-semibold uppercase tracking-[0.08em] text-foreground">
        {t[section.title]}
      </h2>
      {/* A tile each on a computer; one card of rows on a phone. */}
      <ul className="grid lg:grid-cols-3 lg:gap-3 max-lg:bg-surface max-lg:border max-lg:border-border max-lg:rounded-card max-lg:overflow-hidden max-lg:divide-y max-lg:divide-border">
        {section.items.map((item) => (
          <li key={item.path} className="min-w-0">
            <OverviewLink href={`/grupper/${slug}/admin/${item.path}`} item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * ONE LINK, THE WHOLE TILE OR ROW. Its name is the page's and what is waiting
 * there ("Medlemsanmodninger, 2 venter"); the line about the page is its
 * description, read after a pause rather than as part of the name. The
 * number in the bubble is for the eye.
 *
 * One markup for both shapes, placed on a grid: on a phone the icon and the
 * badge stand beside both lines and a chevron ends the row; on a computer the
 * icon, the title and the badge share the first line and the description
 * runs under all three.
 */
function OverviewLink({ href, item }: { href: string; item: NavItem }) {
  const t = useT(m);
  const id = useId();
  return (
    <Link
      href={href}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-desc`}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 min-h-11 px-3.5 py-3 text-foreground transition-colors hover:bg-surface-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary lg:h-full lg:content-start lg:p-4 lg:border lg:border-border lg:rounded-card"
    >
      <span className="row-span-2 lg:row-span-1 w-8 h-8 shrink-0 flex items-center justify-center rounded-lg bg-primary-muted text-primary">
        {item.icon}
      </span>
      <span id={`${id}-title`} className="col-start-2 row-start-1 text-[0.9375rem] lg:text-sm font-semibold leading-5 [overflow-wrap:anywhere]">
        {t[item.label]}
        {!!item.count && <span className="sr-only">, {t.waiting(item.count)}</span>}
      </span>
      <span
        id={`${id}-desc`}
        className="col-start-2 row-start-2 mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground [overflow-wrap:anywhere] lg:col-start-1 lg:col-span-3 lg:mt-2"
      >
        {t[item.description]}
      </span>
      <span className="col-start-3 row-start-1 row-span-2 lg:row-span-1 flex items-center gap-2">
        {!!item.count && (
          <span
            aria-hidden="true"
            className="min-w-5 h-5 px-1.5 flex items-center justify-center rounded-full border border-transparent bg-primary text-primary-foreground text-xs font-medium"
          >
            {item.count > 99 ? "99+" : item.count}
          </span>
        )}
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-subtle-foreground lg:hidden"
        >
          <path d="m9 6 6 6-6 6" />
        </svg>
      </span>
    </Link>
  );
}
