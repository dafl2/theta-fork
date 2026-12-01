"use client";

import { Fragment, useState } from "react";
import type { NewsChip } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CHOSEN_FILL } from "@/components/ui/forcedColors";
import { cn } from "@/components/ui/cn";
import { NewsCard, PoliceCard } from "@/experiments/news/NewsCard";
import { NewsSettingsDialog, areaName } from "@/experiments/news/NewsSettingsDialog";
import type { FeedTab } from "@/experiments/news/FeedTabs";
import { useNewsList, useNewsPrefs, useNewsSources, useSaveNewsPrefs } from "@/experiments/news/useNews";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/experiments/news/messages";
import { Loader } from "@/components/ui/Loading";

/**
 * The Nyheder tab's content. It mounts only while the tab is chosen: every
 * news request starts there, so a reader who stays on Grupper makes none.
 * Leaving the tab unmounts it; the queries' cache and the remembered chip
 * bring it back as it was.
 */
export function NewsPanel({ tab }: { tab: FeedTab }) {
  return tab === "news" ? <NewsTab /> : null;
}

/**
 * PER MEMBER ON THIS DEVICE, in `localStorage`: the last chip chosen, and
 * whether the "Vælg din kommune" card was put away. Keyed by member, like the
 * app, so the next person on a shared computer neither inherits the choice nor
 * learns the kommune in it. Everything else about the tab is on the server
 * (OSO-1075).
 *
 * Read in a `useState` initialiser rather than an effect, which elsewhere in
 * this app would be a hydration mismatch: this component is never rendered on
 * the server, because it mounts only once `/me` says the experiment is on, and
 * the server never has `/me` (`useMe`), not even on `/feed/nyheder`. Every
 * access is wrapped, since the accessor throws where site data is blocked;
 * the fallback is the default chip and the card shown.
 */
const chipStorageKey = (userId: number | undefined) => `theta:news:chip:${userId}`;
const pickDismissedKey = (userId: number | undefined) => `theta:news:pick-kommune-dismissed:${userId}`;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // No storage: it holds for this visit only.
  }
}

/** Stable across saves, and the same key the app remembers (OSO-1075 contract). */
const chipKey = (chip: NewsChip) => `${chip.kind}:${chip.kommuner.join(",")}`;

/** "Silkeborg", "Silkeborg og Herning", "Aarhus, Odder og Skanderborg". */
function joinNames(names: string[], and: string): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}`;
}

function NewsTab() {
  const t = useT(m);
  const tc = useT(common);
  const { data: prefs, isError: prefsFailed } = useNewsPrefs();
  const { data: sources, isPending: sourcesPending } = useNewsSources();
  const save = useSaveNewsPrefs();
  // Signed in by the time the tab exists: the tabs come from `/me`.
  const userId = useCurrentUser().data?.id;
  const [chosen, setChosen] = useState(() => read(chipStorageKey(userId)));
  const [pickDismissed, setPickDismissed] = useState(() => read(pickDismissedKey(userId)) === "1");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const chips = prefs?.chips ?? [];
  // The remembered chip if it still exists (kommuner change), else the first
  // local one, else Alle.
  const chip =
    chips.find((c) => chipKey(c) === chosen) ??
    chips.find((c) => c.kind === "local") ??
    chips.find((c) => c.kind === "all");
  const sourceIds = chip?.sourceIds ?? [];
  const list = useNewsList(sourceIds);

  if (!prefs) {
    return (
      <p className="py-4 text-center text-sm text-muted-foreground">
        {prefsFailed ? t.loadFailed : tc.loading}
      </p>
    );
  }

  const label = (c: NewsChip) =>
    c.kind === "local"
      ? joinNames(c.kommuner.map((k) => areaName(k, t.greenland)), t.and)
      : c.kind === "national"
        ? t.denmark
        : t.all;
  const source = (id: string) => sources?.find((s) => s.id === id);
  const fewerFrom = (id: string) =>
    save.mutate((current) => ({ kommuner: current.kommuner, mutedSourceIds: [...current.mutedSourceIds, id] }));
  // One card per story: two regions' desks can both carry it, a regional desk
  // and the national DR too (one row per source since OSO-1118, so twice on
  // Alle), and a case updated between two pages comes twice. First wins.
  const seen = new Set<number | string>();
  const items = (list.data?.pages.flatMap((page) => page.items) ?? []).filter((i) => {
    if (seen.has(i.id) || seen.has(i.url)) return false;
    seen.add(i.id).add(i.url);
    return true;
  });

  return (
    <div className="space-y-4">
      {/* The chips on a line of their own on a phone, the settings beside
          them where there is room. Wider than the line, the chips scroll
          rather than wrap; the padding keeps the focus ring inside the scroller. */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div role="group" aria-label={t.chipsLabel} className="-m-1 flex min-w-0 flex-1 basis-80 gap-2 overflow-x-auto p-1 no-scrollbar">
          {chips.map((c, i) => (
            <Fragment key={chipKey(c)}>
              {/* The bar between the reader's own areas and the two that are everybody's. */}
              {c.kind === "national" && i > 0 && <span aria-hidden className="w-px shrink-0 self-stretch bg-border" />}
              <button
                type="button"
                aria-pressed={c === chip}
                onClick={() => {
                  setChosen(chipKey(c));
                  write(chipStorageKey(userId), chipKey(c));
                }}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                  c === chip
                    ? `border-primary bg-primary text-primary-foreground ${CHOSEN_FILL}`
                    : "border-border bg-surface text-foreground hover:bg-surface-2",
                )}
              >
                {label(c)}
              </button>
            </Fragment>
          ))}
        </div>
        <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setSettingsOpen(true)}>
          {t.settings}
        </Button>
      </div>

      {/* A "Færre fra" that did not save; the dialog shows its own. */}
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {tc.somethingWentWrongTryAgain}
        </p>
      )}

      {prefs.kommuner.length === 0 && !pickDismissed && (
        <Card className="p-4">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0 space-y-3">
              <p className="text-sm font-medium text-foreground">{t.pickKommune}</p>
              <Button size="sm" onClick={() => setSettingsOpen(true)}>
                {t.pickKommuneButton}
              </Button>
            </div>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t.hidePickKommune}
              className="shrink-0 px-2 text-muted-foreground"
              onClick={() => {
                setPickDismissed(true);
                write(pickDismissedKey(userId), "1");
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </Button>
          </div>
        </Card>
      )}

      {sourceIds.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{t.allMuted}</Card>
      ) : list.isError && items.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{t.loadFailed}</Card>
      ) : list.isPending || sourcesPending ? (
        // The outlets too: without them a police message would draw as an
        // article for a moment, then change shape.
        <Loader />
      ) : items.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{t.empty}</Card>
      ) : (
        items.map((item) => {
          const from = source(item.sourceId);
          const Item = from?.kind === "police" ? PoliceCard : NewsCard;
          return (
            <Item
              key={item.id}
              item={item}
              // The id is readable enough ("ekstra-bladet") while the list loads.
              sourceName={from?.name ?? item.sourceId}
              sourceIcon={from?.iconUrl}
              onFewerFrom={() => fewerFrom(item.sourceId)}
            />
          );
        })
      )}

      {sourceIds.length > 0 && list.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="secondary" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            {list.isFetchingNextPage ? tc.loading : tc.showMore}
          </Button>
        </div>
      )}
      {list.isFetchNextPageError && (
        <p role="alert" className="text-center text-sm text-destructive">
          {t.loadFailed}
        </p>
      )}

      {settingsOpen && (
        <NewsSettingsDialog prefs={prefs} sources={sources ?? []} onClose={() => setSettingsOpen(false)} />
      )}
    </div>
  );
}
