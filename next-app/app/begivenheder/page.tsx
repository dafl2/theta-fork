"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { EventsLoading, EventsView } from "./EventsView";

/**
 * `useSearchParams()` opts a page out of static prerendering unless it sits
 * inside a Suspense boundary — `next build` refuses the page outright
 * otherwise, which is how this was found (the typecheck and the unit tests
 * cannot see it; only a production build can). Same shape as `login/page.tsx`,
 * which reads the query string for the same reason.
 */
export default function EventsPage() {
  return (
    <Suspense fallback={<EventsLoading />}>
      <EventsPageInner />
    </Suspense>
  );
}

/**
 * The old way to the composer, `?opret=1` (with a bot's draft or `?gruppe=`),
 * now leads to its page — links already handed out keep working.
 */
function EventsPageInner() {
  const search = useSearchParams();
  const router = useRouter();
  const opening = search.get("opret") === "1";
  useEffect(() => {
    if (!opening) return;
    const rest = new URLSearchParams(search);
    rest.delete("opret");
    const query = rest.toString();
    router.replace(`/begivenheder/opret${query ? `?${query}` : ""}`);
  }, [opening, search, router]);
  return <EventsView />;
}

