"use client";

import { useState } from "react";
import type { NewsItem } from "@theta/api-client";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { TimeAgo } from "@/components/TimeAgo";
import { ShareNewsDialog } from "@/experiments/news/ShareNewsDialog";
import { formatShortDateTime, formatTime } from "@/lib/dates";
import type { Locale } from "@/lib/i18n/core";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/experiments/news/messages";

/**
 * ONE NEWS ARTICLE IN THE NYHEDER TAB.
 *
 * DELIBERATELY UNLIKE A POST, a rule from when these cards were mixed into
 * the group feed and still worth keeping in a tab of their own: a shared
 * article lands in a group as an ordinary post, and the two should never be
 * mistaken for each other. So: no avatar, no speech-bubble geometry, a
 * smaller headline than a post's body, and the outlet's name stated plainly
 * at the top of every card.
 *
 * WHAT IT MAY SHOW is fixed by the schema — headline, deck, one image, the
 * outlet — and the image is HOTLINKED from the publisher's own CDN. Some of
 * them refuse cross-origin requests, so a broken image is an ordinary outcome
 * rather than an error: `onError` drops it and the card reflows into its
 * textual form, which is why the image is never given a reserved grey box to
 * collapse into.
 *
 * TWO ACTIONS, because the feature has one goal. "Del" is the whole point;
 * "Færre som denne" is the honest response to a card somebody did not want.
 */
export function NewsCard({
  item,
  sourceName,
  sourceIcon,
  onFewerFrom,
}: {
  item: NewsItem;
  /** The outlet's display name. Falls back to the id, which is readable
   *  enough ("ekstra-bladet") to be better than an empty label. */
  sourceName: string;
  /** The outlet's icon (`NewsSource.iconUrl`); absent while the outlets load. */
  sourceIcon?: string;
  /** Mutes this outlet (`mutedSourceIds`, the tab's settings). */
  onFewerFrom: () => void;
}) {
  const t = useT(m);
  const [sharing, setSharing] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = item.imageUrl !== null && !imageFailed;

  return (
    <article className="bg-surface rounded-xl border border-border overflow-hidden">
      <div className="px-4 pt-3 pb-2 flex items-center gap-2">
        <SourceIcon src={sourceIcon} />
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {sourceName}
        </span>
        <span className="text-xs text-subtle-foreground">
          · {t.newsLabel} · <TimeAgo date={item.updatedAt ?? item.publishedAt} />
        </span>
      </div>

      <a
        href={item.url}
        target="_blank"
        /**
         * `noopener` IS NOT OPTIONAL HERE. Every one of these links leaves the
         * site to a page Theta does not control; without it the opened page
         * gets a handle on this window and can navigate it. `noreferrer` also
         * keeps Theta's URL out of the publisher's logs, which costs the
         * reader nothing and is not ours to hand over.
         */
        rel="noopener noreferrer"
        className="block hover:bg-surface-2 transition-colors"
      >
        {showImage && (
          // A plain img and not `next/image`: the API already hands us its own
          // image-proxy path, so the reader never contacts the publisher, and
          // an optimiser would add a second, longer-lived copy of the bytes.
          // 16:9 like the app and like most og:images, so heads are not cut off.
          <img
            src={item.imageUrl ?? ""}
            alt=""
            loading="lazy"
            className="w-full aspect-video object-cover"
            onError={() => setImageFailed(true)}
          />
        )}
        <div className="px-4 py-3">
          <h3 className="text-sm font-semibold text-foreground leading-snug">
            {item.title}
          </h3>
          {item.summary && (
            <p className="mt-1 text-sm text-muted-foreground line-clamp-3">
              {item.summary}
            </p>
          )}
        </div>
      </a>

      <div className="px-4 pb-3 flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setSharing(true)}>
          {t.shareInGroup}
        </Button>
        <Button variant="ghost" size="sm" onClick={onFewerFrom}>
          {t.fewerFrom(sourceName)}
        </Button>
      </div>

      {/* Mounted only while sharing: it reads the reader's groups, and a
          feed of twenty cards has no business asking twenty times. */}
      {sharing && (
        <ShareNewsDialog
          item={item}
          sourceName={sourceName}
          open
          onClose={() => setSharing(false)}
        />
      )}
    </article>
  );
}

/**
 * ONE POLICE MESSAGE: slim, because that is all there is. Via Ritzau's
 * "Politi Update" feeds carry a title and a link, no teaser and no picture,
 * so the card is the badge, the district, the title and the time.
 *
 * A CASE THAT MOVES STAYS ONE CARD. The ingest folds every update to a case
 * into one item and stamps `updatedAt` (null on everything else), and the
 * list sorts by it, so an updated case rises with "Opdateret 14.05" rather
 * than appearing twice.
 *
 * "Færre fra" stays: a busy district is exactly what a reader will want to
 * switch off. No "Del i en gruppe": a one-line police report is not what the
 * share flow (write why you are sharing it) was made for.
 */
export function PoliceCard({
  item,
  sourceName,
  sourceIcon,
  onFewerFrom,
}: {
  item: NewsItem;
  sourceName: string;
  sourceIcon?: string;
  onFewerFrom: () => void;
}) {
  const t = useT(m);
  const locale = useLocale();
  return (
    <article className="bg-surface rounded-xl border border-border overflow-hidden">
      {/* `noopener noreferrer` for the reasons `NewsCard` gives. */}
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block px-4 pt-3 pb-2 hover:bg-surface-2 transition-colors"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <Badge tone="primary">{t.police}</Badge>
          <SourceIcon src={sourceIcon} />
          <span className="font-medium text-muted-foreground">{sourceName}</span>
          {/* An updated case says when below instead ("Opdateret …"): its
              first message can be older than the window it is listed in, and
              the same moment twice says nothing. */}
          {!item.updatedAt && (
            <span className="text-subtle-foreground">
              · <TimeAgo date={item.publishedAt} />
            </span>
          )}
        </div>
        <h3 className="mt-1.5 text-sm font-semibold text-foreground leading-snug">{item.title}</h3>
        {item.updatedAt && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t.updatedAt(updatedLabel(item.updatedAt, locale))}
          </p>
        )}
      </a>
      <div className="px-4 pb-3">
        <Button variant="ghost" size="sm" onClick={onFewerFrom}>
          {t.fewerFrom(sourceName)}
        </Button>
      </div>
    </article>
  );
}

/**
 * "14.05" today, "19. oktober 14.05" on an earlier day. The reader's own zone:
 * the tab is only ever drawn in the browser (it mounts on a click), so there
 * is no server render for it to disagree with.
 */
function updatedLabel(iso: string, locale: Locale): string {
  const today = new Date(iso).toDateString() === new Date().toDateString();
  return today ? formatTime(iso, locale) : formatShortDateTime(iso, locale);
}

/**
 * The outlet's icon beside its name, through our proxy like the article image. On a
 * white tile in both themes: several (the police's, Politiken's, JP's) are dark
 * on transparent and would vanish on a dark card. Decorative, since the name
 * is right next to it; dropped if the site refuses it.
 */
function SourceIcon({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return (
    <img
      src={src}
      alt=""
      width={16}
      height={16}
      loading="lazy"
      className="size-4 shrink-0 rounded-[4px] bg-white object-contain ring-1 ring-border"
      onError={() => setFailed(true)}
    />
  );
}
