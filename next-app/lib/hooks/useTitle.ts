import { useEffect } from "react";
import { useEmojiCatalog } from "./useEmojiCatalog";
import { useUnreadBadgeTotal } from "./useConversations";

/** The root layout's title, used for any route that sets none of its own. */
const FALLBACK_TITLE = "Theta";

/**
 * Sets document.title to "suffix | Theta" (or just "Theta" if no suffix),
 * with a "(N) " in front of it while anything is unread.
 */
export function useTitle(suffix?: string | null) {
  /**
   * THE `(N)` IN THE TAB (OSO-709): notifications plus unread conversations,
   * the same number the OS badge shows, because they answer the same question
   * from a different place. It lives HERE rather than in a layout component
   * because this hook is the one writer of `document.title` — a prefix applied
   * anywhere else would be wiped by the next route that set its own title.
   *
   * No request of its own: `useUnreadBadgeTotal` reads the `/me` document the
   * header is already polling (§1.10).
   */
  const unread = useUnreadBadgeTotal();

  /**
   * ONLY WHEN THE TITLE COULD CONTAIN ONE. `resolveEmojiShortcodes` needs the
   * whole standard catalog, which is a download (see `loadEmojiCatalog`), and
   * a title with no colon in it has nothing to resolve — so the overwhelming
   * majority of page views never ask for it. The ones that do render the raw
   * name for one commit and the resolved one as soon as it lands, which is
   * also what the server does for the whole of its first paint.
   */
  const catalog = useEmojiCatalog(!!suffix && suffix.includes(":"));

  useEffect(() => {
    const resolved = suffix && catalog ? catalog.resolveShortcodes(suffix) : suffix;
    const base = resolved ? `${resolved} | Theta` : FALLBACK_TITLE;
    const title = unread > 0 ? `(${unread}) ${base}` : base;
    document.title = title;

    /**
     * THE SAME TITLE AS THE SERVER WRITES IT, which is not always `base`.
     *
     * `generateMetadata` passes the name RAW — `title: group.name` — and the
     * root layout's `"%s | Theta"` template appends the suffix, so the server's
     * string is the unresolved one. This hook resolves `:shortcode:` first, so
     * for a group called `Klima :earth_africa:` the two differ: ours says
     * "Klima 🌍 | Theta", the server's "Klima :earth_africa: | Theta". Matching
     * only ours meant the count vanished on exactly the routes this was added
     * for, for every name carrying a shortcode.
     *
     * Both strings are still computed here from `suffix`, so the observer can
     * only ever recognise a title this hook derived from its own input.
     */
    const serverBase = suffix ? `${suffix} | Theta` : FALLBACK_TITLE;

    /**
     * Next streams route metadata separately from the page, so React commits
     * its hoisted <title> *after* this effect has run — which is how tab names
     * ended up stuck on the layout's generic "Theta". Re-apply when that
     * happens, but NOT over somebody else's title: the next route's, committed
     * mid-navigation, still gets to win.
     *
     * THREE THINGS COUNT AS OURS, and the last two are the whole of OSO-709 on
     * the busiest routes. The first is the bare fallback. The others are our
     * own title without the count, in both the spelling this hook produces
     * (`base`) and the one the SERVER produces (`serverBase`, above) — because
     * a route with metadata commits "Gruppenavn | Theta" over our
     * "(3) Gruppenavn | Theta". Matching only the fallback left the count
     * showing for one frame and then gone for the rest of the visit, on the
     * group page, the single post, the event and the profile.
     *
     * It can only ever restore a prefix onto a string this hook itself
     * computed, character for character, so another route's title is still
     * safe from it.
     */
    const observer = new MutationObserver(() => {
      const ours =
        document.title === FALLBACK_TITLE ||
        document.title === base ||
        document.title === serverBase;
      if (ours && document.title !== title) document.title = title;
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [suffix, unread, catalog]);
}
