"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Group } from "@theta/api-client";
import { Avatar } from "@/components/ui/Avatar";
import { CountBadge } from "@/components/UnreadMarker";
import { useMyGroups } from "@/lib/hooks/useMyGroups";
import { useConversations } from "@/lib/hooks/useConversations";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { conversationTitle } from "@/app/beskeder/participants";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";
import { channelTree } from "./channelTree";
import { GroupRowMenu } from "./GroupRowMenu";
import { NewGroupDialog } from "./NewGroupDialog";
import { BodyPortal } from "@/components/BodyPortal";
import { openQuickSwitcher, switcherShortcut } from "./QuickSwitcher";
import { Loader } from "@/components/ui/Loading";

const DM_LIMIT = 8;

// scroll-mb clears the pinned feedback footer when a row is scrolled into view.
const ROW = "flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors min-w-0 scroll-mb-12";

function UnreadBadge({ n }: { n: number }) {
  const t = useT(m);
  return <CountBadge count={n} label={t.unread(n)} className="ml-auto shrink-0" />;
}

function ChannelRow({ group, nested = false }: { group: Group; nested?: boolean }) {
  const t = useT(m);
  const pathname = usePathname();
  const href = `/gruppe-kanal/${group.slug}`;
  const current = pathname === href;
  // Its tab pages (Medlemmer, …) are the same channel; the admin pages have
  // their own sidebar and are not.
  const active = current || (pathname.startsWith(`/grupper/${group.slug}/`) && !pathname.startsWith(`/grupper/${group.slug}/admin`));
  const unread = !active && group.unreadCount > 0;
  // The menu sits BESIDE the link, not in it: a click in the menu or in a
  // dialog it opens must not also navigate.
  return (
    <div
      className={`group flex items-center rounded-md pr-1 ${
        active ? "bg-primary-muted text-indigo-900 dark:text-indigo-100" : "hover:bg-surface text-foreground"
      }`}
    >
    <Link
      href={href}
      prefetch={false}
      aria-current={current ? "page" : active ? "true" : undefined}
      className={`${ROW} flex-1 ${nested ? "pl-7" : ""}`}
    >
      <span aria-hidden="true" className="text-subtle-foreground shrink-0">#</span>
      <span className={`truncate ${unread ? "font-semibold" : ""}`}>{group.name}</span>
      {group.isFavourite && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label={t.favourite} className="shrink-0 text-amber-400">
          <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
        </svg>
      )}
      {/* None on the open channel: you are reading it, and the stamp only
          lands once per visit. */}
      {!active && <UnreadBadge n={group.unreadCount} />}
    </Link>
    <GroupRowMenu group={group} />
    </div>
  );
}

function Collapser({
  name,
  open,
  onToggle,
}: {
  name: string;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useT(m);
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? t.hideSubGroups(name) : t.showSubGroups(name)}
      className="shrink-0 p-1 rounded text-subtle-foreground hover:bg-surface"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform ${open ? "rotate-90" : ""}`}>
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </button>
  );
}

/**
 * The channel-mode sidebar: every group you are in, sub-groups under their
 * parent, then your newest conversations. Unread comes from the counters the
 * group list and `/conversations` already carry — nothing new is tracked.
 */
export function ChannelSidebar() {
  const t = useT(m);
  const locale = useLocale();
  const pathname = usePathname();
  const { data: me } = useCurrentUser();
  // Polled, because the badges are the only "something happened" signal the
  // mode has, and the list is otherwise five minutes stale.
  const { data: groups, isLoading } = useMyGroups({ enabled: !!me, refetchInterval: 30_000 });
  const { data: conversations } = useConversations({ enabled: !!me });
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [creating, setCreating] = useState(false);
  const toggle = (id: number) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const nodes = channelTree(groups ?? []);
  const dms = conversations?.pages[0]?.items.slice(0, DM_LIMIT) ?? [];

  // Opened by a link or a reload, the open group or conversation can sit
  // below a short window's fold; Slack scrolls it into view. Once per page,
  // so the poll never yanks a list the reader has scrolled themselves; not
  // before both lists are in, as groups loading late push the DMs down.
  const list = useRef<HTMLDivElement>(null);
  const shownFor = useRef<string | null>(null);
  useEffect(() => {
    if (shownFor.current === pathname || !groups || !conversations) return;
    const current = list.current?.querySelector("[aria-current]");
    if (!current) return;
    shownFor.current = pathname;
    current.scrollIntoView({ block: "nearest" });
  }, [pathname, groups, conversations]);

  return (
    <div ref={list} className="flex min-h-full flex-col gap-4 p-3">
      {me && (
        <button
          type="button"
          onClick={openQuickSwitcher}
          className={`${ROW} w-full border border-border bg-surface text-left text-subtle-foreground hover:text-foreground`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
            <circle cx="11" cy="11" r="7" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <span className="truncate">{t.switcherOpen}</span>
          {/* Only where there is a keyboard to press it on. */}
          <kbd className="ml-auto hidden shrink-0 font-sans text-xs pointer-fine:inline">{switcherShortcut()}</kbd>
        </button>
      )}
      <section>
        <h2 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
          {t.groups}
        </h2>
        {isLoading && <Loader fill={false} className="py-4" />}
        {!isLoading && nodes.length === 0 && (
          <p className="px-2 py-1.5 text-sm text-subtle-foreground">{t.noGroups}</p>
        )}
        <ul className="space-y-0.5">
          {nodes.map((node) => {
            const id = node.kind === "group" ? node.group.id : node.parent.id;
            const name = node.kind === "group" ? node.group.name : node.parent.name;
            const open = !collapsed.has(id);
            return (
              <li key={`${node.kind}-${id}`}>
                <div className="flex items-center">
                  {node.kind === "group" ? (
                    <div className="flex-1 min-w-0">
                      <ChannelRow group={node.group} />
                    </div>
                  ) : (
                    <Link
                      href={`/grupper/${node.parent.slug}`}
                      prefetch={false}
                      className={`${ROW} flex-1 text-subtle-foreground hover:bg-surface`}
                    >
                      <span className="truncate">{node.parent.name}</span>
                    </Link>
                  )}
                  {node.children.length > 0 && (
                    <Collapser name={name} open={open} onToggle={() => toggle(id)} />
                  )}
                </div>
                {open && node.children.length > 0 && (
                  <ul className="space-y-0.5 mt-0.5">
                    {node.children.map((child) => (
                      <li key={child.id}>
                        <ChannelRow group={child} nested />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        <Link
          href="/grupper"
          className={`${ROW} mt-1 text-primary hover:bg-surface`}
        >
          <span aria-hidden="true">+</span>
          {t.findGroups}
        </Link>
        {me && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className={`${ROW} w-full text-left text-primary hover:bg-surface`}
          >
            <span aria-hidden="true">+</span>
            {t.newGroup}
          </button>
        )}
        {creating && (
          <BodyPortal>
            <NewGroupDialog onClose={() => setCreating(false)} />
          </BodyPortal>
        )}
      </section>

      <section>
        <h2 className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
          {t.messages}
        </h2>
        <ul className="space-y-0.5">
          {dms.map((c) => {
            const href = `/beskeder/${c.id}`;
            return (
              <li key={c.id}>
                <Link
                  href={href}
                  prefetch={false}
                  aria-current={pathname === href ? "page" : undefined}
                  className={`${ROW} ${
                    pathname === href ? "bg-primary-muted" : "hover:bg-surface"
                  } text-foreground`}
                >
                  <Avatar url={c.avatar.small} name={conversationTitle(c, { locale })} alt="" size="xs" />
                  <span className={`truncate ${c.unreadCount > 0 ? "font-semibold" : ""}`}>
                    {conversationTitle(c, { locale })}
                  </span>
                  <UnreadBadge n={c.unreadCount} />
                </Link>
              </li>
            );
          })}
        </ul>
        <Link href="/beskeder" className={`${ROW} mt-1 text-primary hover:bg-surface`}>
          {t.allMessages}
        </Link>
        {me && (
          <Link href="/beskeder/ny" prefetch={false} className={`${ROW} text-primary hover:bg-surface`}>
            <span aria-hidden="true">+</span>
            {t.newMessage}
          </Link>
        )}
      </section>
    </div>
  );
}
