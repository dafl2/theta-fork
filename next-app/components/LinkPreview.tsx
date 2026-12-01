"use client";

import { useLinkPreview } from "@/lib/hooks/useLinkPreview";
import { LINK_CARD_FRAME } from "./LinkPreviewCard";

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function Skeleton() {
  return (
    <div className={`${LINK_CARD_FRAME} rounded-card border border-border bg-surface overflow-hidden animate-pulse`}>
      <div className="flex">
        <div className="flex-1 p-3 space-y-2">
          <div className="h-3 w-24 bg-muted rounded" />
          <div className="h-4 w-3/4 bg-muted rounded" />
          <div className="h-3 w-full bg-muted rounded" />
        </div>
        <div className="w-[120px] h-[90px] bg-muted shrink-0" />
      </div>
    </div>
  );
}

function FallbackLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${LINK_CARD_FRAME} block rounded-card border border-border bg-surface px-3 py-2.5 text-sm text-primary hover:bg-surface-2 transition-colors truncate`}
    >
      {getDomain(url)}
    </a>
  );
}

/**
 * A SEEDED PICTURE IS ONLY USED WHEN IT IS OURS TO SERVE — OSO-770.
 *
 * Everything else the card draws from somebody else's page arrives through
 * `GET /link-previews`, which now hands back `imageUrl` pointing at our own
 * image proxy, so rendering a feed no longer fetches from the sites that were
 * linked to. The seed below is the one path that bypasses the API entirely: it
 * is read out of the cooked HTML of a MIGRATED post, where Discourse had
 * already written the thumbnail address it resolved — often the publisher's own
 * CDN. Rendering that is the same third-party request by another route, and
 * nothing client-side can sign it into the proxy.
 *
 * So a foreign address is not drawn. The card does not simply LOSE the picture,
 * though: the API resolves the same link into a proxied `imageUrl`, so a seed
 * whose image we cannot use falls back to asking for one. That is a request per
 * such card — the thing the seed exists to avoid — and it is still the right
 * trade, because it goes to our own API rather than to the publisher, only
 * migrated posts have a seed at all, and the alternative is a text-only card
 * forever. The seed's title and description are used either way, so a site that
 * blocks our fetcher still cannot downgrade the card.
 *
 * ROOT-RELATIVE ONLY, rather than "same origin as `window.location`": this
 * component server-renders, `window` is not there to compare against, and a
 * rule that answered differently on the server and on the client would be a
 * hydration mismatch. The cost is one needless round-trip for whichever
 * migrated cards spell our own host absolutely.
 */
function ownImage(src: string | null | undefined): string | null {
  // `//host/path` is protocol-relative and goes somewhere else entirely.
  return src && src.startsWith("/") && !src.startsWith("//") ? src : null;
}

/**
 * Metadata the caller already has, so the card can render without a round-trip.
 * A resolved Discourse onebox carries exactly this — see `extractOneboxes`.
 */
interface LinkPreviewSeed {
  title?: string | null;
  description?: string | null;
  image?: string | null;
  favicon?: string | null;
}

interface LinkPreviewProps {
  url: string;
  /**
   * Pre-resolved metadata. When it has a title the card renders straight from
   * it and `/api/og` is never called — that saves a request per link per
   * render, and stops a site that blocks our fetcher from *downgrading* a card
   * we already had the content for to a bare domain link.
   */
  seed?: LinkPreviewSeed;
}

/**
 * The onebox shape: text left, thumbnail right. Migrated posts still carry the
 * markup this reads, so it renders in the same feed as `ThetaShareCard` and
 * takes the same frame and the same surface — two cards a scroll apart that
 * disagreed about their width would read as one of them being broken.
 */
export function LinkPreview({ url, seed }: LinkPreviewProps) {
  const seeded = Boolean(seed?.title);
  const seedImage = ownImage(seed?.image);
  // A seeded card asks the API for ONE thing: a picture it is allowed to draw.
  const needsImage = seeded && !seedImage && Boolean(seed?.image);
  const { data, isLoading, isError } = useLinkPreview(url, !seeded || needsImage);

  if (seeded) {
    return (
      <Card
        url={url}
        data={{
          ...seed!,
          // The seed still wins on text; only the address of the picture moves.
          image: seedImage ?? data?.image ?? null,
          favicon: ownImage(seed!.favicon),
        }}
      />
    );
  }
  if (isLoading) return <Skeleton />;
  if (isError || !data?.title) return <FallbackLink url={url} />;

  return <Card url={url} data={data} />;
}

function Card({ url, data }: { url: string; data: LinkPreviewSeed }) {
  const domain = getDomain(url);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${LINK_CARD_FRAME} block rounded-card border border-border bg-surface overflow-hidden hover:bg-surface-2 transition-colors`}
    >
      <div className="flex">
        <div className="flex-1 min-w-0 p-3">
          <div className="flex items-center gap-1.5 mb-1">
            {data.favicon && (
              <img
                src={data.favicon}
                alt=""
                className="w-4 h-4 rounded-sm"
                onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
              />
            )}
            <span className="text-xs text-muted-foreground truncate">{domain}</span>
          </div>
          <div className="font-medium text-sm text-foreground line-clamp-2 leading-snug">
            {data.title}
          </div>
          {data.description && (
            <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5 leading-relaxed">
              {data.description}
            </div>
          )}
        </div>
        {data.image && (
          <div className="w-[120px] shrink-0">
            <img
              src={data.image}
              alt=""
              className="w-full h-full object-cover"
              onError={(e) => { (e.target as HTMLImageElement).parentElement!.style.display = "none"; }}
            />
          </div>
        )}
      </div>
    </a>
  );
}
