import { cache } from "react";
import type { Metadata } from "next";
import { notFound, unstable_rethrow } from "next/navigation";
import { isThetaError, type UserProfile } from "@theta/api-client";
import { thetaServerApi } from "@/lib/api/theta-server";
import { parseUserId } from "@/lib/profileHref";
import about from "@/lib/i18n/messages/about";
import ProfileClient from "./ProfileClient";

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL ?? "https://app.theta.dk";

/**
 * `/profil/{id}` — ID-ADDRESSED, WITH NO USERNAME FALLBACK (ruling O-21a)
 *
 * This route used to be `/profil/{username}`. It is not a rename and the old
 * spelling must not come back as a fallback, because a route that resolved
 * "either a username or an id" would serve THE WRONG PERSON'S PROFILE:
 *
 *     SELECT count(*) FROM users a
 *       JOIN users b ON b.username = a.id::text AND b.id <> a.id;   -- 10
 *
 * Ten accounts carry a numeric username equal to a DIFFERENT user's id, and
 * those ten are precisely the real migrated Theta accounts (`10177`, `10001`,
 * …) — the ~100k readable handles are seeded demo data. It is the ambiguity D8
 * solved for groups with the `groups_slug_not_numeric` CHECK, except here the
 * numeric form is the one that is real, so that constraint is not available
 * and the only safe route is one that accepts nothing else.
 *
 * So a segment that is not a positive integer is `notFound()` — deliberately
 * NOT "try it as a username", and deliberately not a redirect either, because
 * a redirect would need the same unsafe resolution to know where to go.
 *
 * WHAT IT COSTS, accepted in O-21: `/profil/<username>` links in old mails and
 * in stored mention anchors stop resolving. §5.4 already took that trade for
 * comment anchors at a comparable amount of real content. (`PostHtml` defuses
 * the subset of those anchors that is worse than a dead link — the NUMERIC
 * handles, which this route would resolve to a different real person.)
 *
 * `parseUserId` lives in `lib/profileHref.ts`, with `profileHref` — the one
 * module that states how a profile is addressed, in both directions, and the
 * one the unit tests exercise without booting a server component.
 */
/** Media URLs are relative paths (`/api/v1/media/{id}/…`); OG images must not be. */
function absolute(url: string | null): string {
  if (!url) return `${BASE_URL}/icon-192.png`;
  try {
    return new URL(url, BASE_URL).toString();
  } catch {
    return `${BASE_URL}/icon-192.png`;
  }
}

const fallbackMetadata = (tagline: string): Metadata => ({
  title: { absolute: "Theta" },
  openGraph: {
    title: "Theta",
    description: tagline,
    siteName: "Theta",
    type: "website",
    images: [{ url: `${BASE_URL}/icon-192.png` }],
  },
  twitter: { card: "summary_large_image" },
});

/**
 * The server-side read, and it goes through `thetaServerApi` rather than a bare
 * `fetch` for the reason §5.4 states flatly: a server component must forward
 * the incoming `Cookie` header on every API call. The old version of this
 * function did not — it read the legacy profile route anonymously — and since
 * OSO-695 that would be a 401 for everybody: `GET /users/{id}` is signed-in
 * only, so without the cookie a member following a link would get "Theta" in
 * the tab while the page below rendered the person.
 *
 * The forwarded cookie is also why `thetaServerApi` fetches `no-store`. The
 * answer is viewer-shaped (A7 filters the counts and the group list), so it
 * must never land in the shared Data Cache — which is exactly what the
 * `next: { revalidate: 60 }` this replaces would have done the moment a
 * session rode along with it.
 *
 * `cache()` is what lets `generateMetadata` and the page body both ask without
 * it becoming two requests: they run in one React request scope, and the Data
 * Cache that would normally have deduplicated them is deliberately off.
 *
 * FOUR OUTCOMES, NOT TWO. A 404 and a transport failure must not be treated
 * alike: the first is a real answer and the page owes the visitor a 404, the
 * second is our problem and must not turn a live profile into "does not
 * exist" because the backend blinked.
 *
 * `"signedOut"` is the 401 (OSO-695), and it is the caller `middleware.ts`
 * lets through without a session: a crawler or a link unfurler. It gets the
 * generic card and a page seeded with nothing — no name, no bio, no face —
 * which is the product owner's rule that nobody outside Theta gets a person
 * out of it. Not folded into `"unavailable"`, which it would otherwise land in:
 * that one means "our problem", and this is a correct answer.
 *
 * AND THE 401 ONLY EVER NAMES AN ACTIVE ACCOUNT. `GET /users/{id}` resolves
 * the id BEFORE it refuses (see the route's visibility note): an id that
 * names nothing — missing, deleted, staged, deactivated — is the same 404
 * for the anonymous caller it always was, so `notFound()` below still fires
 * and a deleted profile can be de-indexed. Were the 401 thrown before the
 * lookup, every id in the space would render the generic card under a 200 —
 * a soft-404 across the whole directory. That resolve-then-refuse answer is
 * also why this loader does NOT skip the backend call when the request
 * carries no cookie: for the anonymous caller the call IS the existence
 * check, and it is one indexed row read on the backend.
 */
type ProfileRead = UserProfile | "notFound" | "signedOut" | "unavailable";

const loadProfile = cache(async (rawId: string): Promise<ProfileRead> => {
  const id = parseUserId(rawId);
  if (id === null) return "notFound";

  try {
    const api = await thetaServerApi();
    return await api.user(id);
  } catch (error) {
    // `lib/api/server-reads.ts` states the rule — `unstable_rethrow` first in
    // every catch — and this is the loader that lives outside that file, so it
    // is the one that would quietly fall out of step. Next's `notFound()`,
    // `redirect()` and dynamic-rendering bailout are all `instanceof Error`,
    // and the two lines below would turn each into `"unavailable"`: the page
    // prerenders with no seed instead of forcing a dynamic render, and it
    // presents as "the profile seeding broke".
    unstable_rethrow(error);
    // Missing, staged or deleted — one answer, on purpose (D7), and this page
    // must not tell them apart either.
    if (isThetaError(error, "notFound")) return "notFound";
    if (isThetaError(error, "unauthenticated")) return "signedOut";
    return "unavailable";
  }
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const profile = await loadProfile(id);
  // The card is Danish whoever asks (docs/i18n/README.md, link previews).
  const { tagline } = about.da;
  if (typeof profile === "string") return fallbackMetadata(tagline);

  // `name` is the only human label on the wire now (O-21) and the SERVER
  // guarantees it is never blank — `displayName()` writes `Bruger {id}` for a
  // row with no name, so there is no `name || username` fallback left to do.
  const title = profile.name ?? "Theta";
  const description = profile.bioText?.slice(0, 200) ?? tagline;

  return {
    title,
    openGraph: {
      title,
      description,
      siteName: "Theta",
      type: "website",
      images: [{ url: absolute(profile.avatar.large) }],
    },
    twitter: { card: "summary_large_image" },
  };
}

export default async function ProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await loadProfile(id);

  /**
   * A REAL 404, with the status to match.
   *
   * It covers a username, a slug, `0` and a negative number — none of which is
   * an address on this route and none of which ever becomes one — as well as
   * an id that resolves to nothing the viewer may see. The four cases are one
   * answer (D7), and the status has to be one answer too: a page that renders
   * "findes ikke" under a 200 tells a crawler the URL is fine.
   *
   * `"unavailable"` deliberately falls through and renders: the backend being
   * unreachable for one request is not a missing profile, and the client query
   * below retries it (`retryUnlessRefused`, twice). After those two it draws
   * "Profilen kunne ikke indlæses" with a retry the visitor can press
   * (OSO-691), which is why falling through here is safe.
   */
  if (profile === "notFound") notFound();

  const userId = parseUserId(id);
  if (userId === null) notFound();

  /**
   * AND THE DOCUMENT IT TOOK TO ANSWER THAT GOES DOWN WITH IT (OSO-686).
   *
   * `loadProfile` was read purely to decide the `notFound()` above, then thrown
   * away, while `ProfileClient` fetched the same `GET /users/{id}` again from
   * the browser once ~470 kB of JavaScript had arrived. Seeding it puts the
   * profile in the HTML instead of behind the skeleton — the same change
   * OSO-673 made for the post page, using the same machinery.
   *
   * IT SAVES THE REQUEST OUTRIGHT HERE, which the post page's seed did not.
   * That query spreads `livePollOptions()` and its mandatory `staleTime: 0`, so
   * the browser re-reads on mount regardless; this one takes the 60 s global
   * from `lib/query-client.ts`, and react-query stamps `initialData` as fetched
   * now — so the seeded entry is simply used.
   *
   * `"unavailable"` is the transport failure, and it deliberately seeds
   * NOTHING: a backend blink must not be dressed up as a profile, so the page
   * renders and the client query runs and answers for itself. That is the
   * distinction `loadProfile`'s outcome type exists to keep, and it is why
   * this is not simply `profile || null`. `"signedOut"` seeds nothing either —
   * there is nothing to seed — and the client draws "Log ind for at se
   * profilen" from its own 401.
   *
   * WHAT THE CLIENT THEN DOES, since OSO-691, is draw its own error state.
   * `ProfileClient` reads `error` for `notFound`, for `unauthenticated`
   * (OSO-695) and — the arm that closed this gap — for everything else, which
   * gets "Profilen kunne ikke indlæses" and a "Prøv igen" button. Until then
   * every other failure fell through to `isLoading || !profile` and rendered
   * the pulsing skeleton, so a 500 or a timeout on BOTH the server read and
   * the client read left the visitor on an animation with nothing to press.
   *
   * The two arms are kept apart on purpose, the way the group layout keeps
   * them: a retry offered on a `notFound` would tell the visitor that the
   * profile exists and merely failed, which is the distinction D7 spends three
   * cases hiding.
   */
  return (
    <ProfileClient
      userId={userId}
      initialProfile={typeof profile === "string" ? null : profile}
    />
  );
}
