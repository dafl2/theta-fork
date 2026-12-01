import type { Metadata } from "next";
import { loadGroup } from "@/lib/api/server-reads";
import GroupLayoutClient from "./GroupLayoutClient";

/**
 * A SKJULT GROUP IS NOT INDEXED, on any page under it (OSO-932). Its whole
 * promise is "vises ikke i søgning", and a link to it pasted somewhere public
 * is exactly what a crawler follows. Set here, in the layout, so every route
 * below inherits it — the pages' own metadata sets titles and cards, never
 * `robots`. `loadGroup` is `cache()`d, so this is the read the layout makes
 * anyway, not a second one.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const group = await loadGroup((await params).slug);
  return group?.privacyLevel === "secret_group" ? { robots: { index: false } } : {};
}

/**
 * THE GROUP DOCUMENT, READ ONCE ON THE SERVER FOR EVERY ROUTE UNDER THIS SLUG.
 *
 * `GroupLayoutClient` renders nothing but "Indlæser gruppe..." until its
 * `useV1Group` resolves, so this is the gate the whole section waits behind —
 * and it was waiting on a browser fetch that could not start until ~470 kB of
 * JavaScript had loaded. Handing it the document it was going to ask for means
 * the gate is already open on the first render, which is what lets anything
 * below it be server-rendered at all.
 *
 * `useV1Group` holds a five-minute `staleTime` and react-query stamps
 * `initialData` as fetched-now, so a seeded entry is used rather than
 * immediately re-read: this REMOVES the request, it does not just move it off
 * the critical path.
 *
 * WHY A PROP AND NOT `<HydrationBoundary>`. The dehydrated-cache recipe is the
 * documented one and it was written first. Measured in this app it does not
 * populate the cache during the SSR pass: with a correct dehydrated state
 * (`status: "success"`, data present, hash matching the key the hook asks for)
 * arriving intact at a client component INSIDE the boundary, `getQueryData` for
 * that exact key still answered `undefined` on the server render — so every
 * screen below drew its skeleton into the HTML exactly as before, and the whole
 * point was lost. It would have hydrated in the browser, saving the request but
 * not the paint. `initialData` is synchronous, is in hand at the first render
 * on both sides, and is already how `useComments` seeds a card's thread — one
 * pattern in the app rather than two.
 *
 * `null` seeds nothing and the client fetches exactly as it used to. That is
 * the whole fallback, and it covers both a 404 (D7) and a transport failure.
 */
export default async function GroupLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const group = await loadGroup(slug);

  return (
    <GroupLayoutClient params={params} initialGroup={group}>
      {children}
    </GroupLayoutClient>
  );
}
