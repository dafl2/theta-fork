"use client";

import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/Avatar";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { CountBadge } from "@/components/UnreadMarker";
import { conversationTitle, otherParticipants, personNameIn } from "@/app/beskeder/participants";
import { useConversations } from "@/lib/hooks/useConversations";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useMyGroups } from "@/lib/hooks/useMyGroups";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";
import { BodyPortal } from "@/components/BodyPortal";
import { conversationItems, groupItems, matchItems } from "./quickSwitch";

/**
 * Ctrl/Cmd+K, as in Slack (OSO-873): type to filter your groups and
 * conversations, arrows to move, Enter to open. Everything in it is what the
 * sidebar already loaded — the same queries, read while the dialog is open.
 *
 * Mounted ONCE, by `ChannelShell`: `/gruppe-kanal` shows the sidebar twice
 * (the nav, and the list page below `lg`), and a listener in each would open
 * two dialogs. The sidebar's "Hop til" button opens it through this store.
 */
let open = false;
const listeners = new Set<() => void>();
const setOpen = (next: boolean) => {
  if (open === next) return;
  open = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const openQuickSwitcher = () => setOpen(true);

/** For tests: modules outlive a test's render. */
export const resetQuickSwitcherForTests = () => setOpen(false);

/** "⌘K" where the key is Cmd, "Ctrl K" elsewhere. Client-only (the sidebar is). */
export function switcherShortcut(): string {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return mac ? "⌘K" : "Ctrl K";
}

export function QuickSwitcher() {
  const isOpen = useSyncExternalStore(subscribe, () => open, () => false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl+K and Cmd+K only: Ctrl+Shift+K and the like stay the browser's.
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      setOpen(!open);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      setOpen(false);
    };
  }, []);

  if (!isOpen) return null;
  return (
    <BodyPortal>
      <SwitcherDialog onClose={() => setOpen(false)} />
    </BodyPortal>
  );
}

function SwitcherDialog({ onClose }: { onClose: () => void }) {
  const t = useT(m);
  const locale = useLocale();
  const router = useRouter();
  const listId = useId();
  const { data: me } = useCurrentUser();
  const { data: groups } = useMyGroups({ enabled: !!me });
  const { data: conversations } = useConversations({ enabled: !!me });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const items = useMemo(() => {
    const personName = personNameIn(locale);
    return [
      ...groupItems(groups ?? []),
      ...conversationItems(
        conversations?.pages.flatMap((p) => p.items) ?? [],
        (c) => conversationTitle(c, { locale }),
        (c) => {
          const other = otherParticipants(c.participants)[0];
          return { url: other?.avatar.small ?? null, name: personName(other) };
        },
      ),
    ];
  }, [groups, conversations, locale]);
  const shown = useMemo(() => matchItems(items, query), [items, query]);
  const at = Math.min(active, Math.max(shown.length - 1, 0));
  const optionId = (i: number) => `${listId}-${i}`;

  // The active row follows the keys into view in a long list.
  useEffect(() => {
    document.getElementById(`${listId}-${at}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, at]);

  const go = (i: number) => {
    const item = shown[i];
    if (!item) return;
    onClose();
    router.push(item.href);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((at + step + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(at);
    }
  };

  return (
    <Dialog open onClose={onClose} align="top" label={t.switcherTitle} className="max-w-lg max-h-[70vh] flex flex-col">
      <div className="p-3 border-b border-border">
        <Input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown.length > 0 ? optionId(at) : undefined}
          aria-label={t.switcherTitle}
          placeholder={t.switcherPlaceholder}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <ul id={listId} role="listbox" aria-label={t.switcherTitle} className="min-h-0 flex-1 overflow-y-auto p-2">
        {shown.map((item, i) => (
          // Chosen with the pointer or the keys; the input keeps the focus
          // throughout, as a combobox's does.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- combobox option: focus stays in the input, whose arrows and Enter choose it
          <li
            key={item.key}
            id={optionId(i)}
            role="option"
            aria-selected={i === at}
            onMouseMove={() => i !== at && setActive(i)}
            onClick={() => go(i)}
            className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
              i === at ? "bg-primary-muted" : ""
            }`}
          >
            {item.kind === "group" ? (
              <span aria-hidden="true" className="w-5 shrink-0 text-center text-subtle-foreground">#</span>
            ) : (
              <Avatar url={item.avatar?.url ?? null} name={item.avatar?.name ?? item.label} size="xs" />
            )}
            <span className={`truncate ${item.unread > 0 ? "font-semibold" : ""}`}>{item.label}</span>
            {item.context && <span className="truncate text-xs text-subtle-foreground">{item.context}</span>}
            <CountBadge count={item.unread} label={t.unread(item.unread)} className="ml-auto shrink-0" />
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="px-4 pb-4 text-sm text-subtle-foreground">{t.switcherEmpty}</p>}
    </Dialog>
  );
}
