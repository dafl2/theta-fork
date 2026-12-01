"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cYouTube";
import { useYouTubeVideo } from "@/lib/hooks/useYouTubeVideo";

/**
 * A YOUTUBE VIDEO THAT DOES NOT CONTACT GOOGLE UNTIL IT IS ASKED TO — OSO-770
 *
 * The embed was already on `youtube-nocookie.com`, and that is not marketing:
 * `www.youtube.com/embed/…` answers with six `Set-Cookie` headers
 * (`VISITOR_INFO1_LIVE`, `YSC`, …) and the nocookie host answers with none —
 * measured, both of them. What it is not is storage-free. Loaded with no
 * interaction at all, the nocookie embed writes `ytidb::LAST_RESULT_ENTRY_KEY`
 * into localStorage and fetches from `jnn-pa.googleapis.com`, `www.google.com`
 * and gstatic.
 *
 * Cookiebekendtgørelsen §3 / ePrivacy 5(3) is about access to storage on the
 * reader's own equipment, cookie or not, and the exemption is for what the
 * reader ASKED FOR. An iframe that loads because somebody scrolled past a post
 * is not that. So nothing of YouTube's is loaded until the play button is
 * pressed — at which point the reader has asked, in the plainest way a reader
 * can.
 *
 * THE POSTER COMES FROM US, not from `img.youtube.com`. A facade that keeps the
 * thumbnail on Google's host still hands Google the IP address of everybody who
 * scrolls past, which is most of what the facade exists to prevent;
 * `GET /api/v1/link-previews/youtube-thumbnail/{id}` fetches it server-side.
 *
 * `autoplay` IS IN THE `allow` LIST HERE, AND OSO-437 STILL HOLDS. That rule —
 * an embed must not be able to start itself, whatever its `src` says — was
 * about an iframe that exists before anybody wants it. This one is created BY
 * the press, so starting to play is obeying the click rather than pre-empting
 * it, and a player that needed a second click on the same button would just
 * read as broken.
 */

/** The poster, proxied. Exported so tests can name the address without guessing. */
export function youtubePosterUrl(videoId: string): string {
  return `/api/v1/link-previews/youtube-thumbnail/${encodeURIComponent(videoId)}`;
}

interface YouTubeEmbedProps {
  videoId: string;
  /** Start as the player, not the facade: the reader picked this video from
   *  `YouTubeList`'s rows, and that tap was the press (OSO-1520). */
  autoplay?: boolean;
}

export function YouTubeEmbed({ videoId, autoplay = false }: YouTubeEmbedProps) {
  const [playing, setPlaying] = useState(autoplay);
  const t = useT(m);
  // Title and channel, through us (OSO-899); absent, the mark stands with "YouTube".
  const { data: video } = useYouTubeVideo(videoId);

  return (
    <div className="youtube-embed">
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`}
          title={t.iframeTitle}
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
        />
      ) : (
        <button
          type="button"
          className="youtube-facade"
          onClick={() => setPlaying(true)}
          /* Says where the video comes from, because pressing it is what sends
             the reader's browser to Google. */
          aria-label={video ? `${t.play}: ${video.title}` : t.play}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={youtubePosterUrl(videoId)}
            alt=""
            loading="lazy"
            decoding="async"
            /* A deleted video, or a thumbnail we could not fetch, leaves the
               black box and the play button — which still works. */
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
          {/* YouTube's mark always, so the reader can see whose player the
              press loads; the title and channel beside it when we have them. */}
          <span className="youtube-facade-meta" aria-hidden="true">
            <svg viewBox="0 0 28 20" width="28" height="20">
              <rect width="28" height="20" rx="5" fill="#f00" />
              <path d="M11 5.5v9l8-4.5z" fill="#fff" />
            </svg>
            <span className="youtube-facade-text">
              {video ? (
                <>
                  <span className="youtube-facade-title">{video.title}</span>
                  {video.channel && <span>{video.channel}</span>}
                </>
              ) : (
                <span className="youtube-facade-title">{t.brand}</span>
              )}
            </span>
          </span>
          <span className="youtube-facade-play" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor" width="28" height="28">
              <path d="M8 5.14v13.72L19 12z" />
            </svg>
          </span>
        </button>
      )}
    </div>
  );
}
