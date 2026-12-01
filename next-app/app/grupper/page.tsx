"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { grupperUrlWasWritten, readGrupperUrl } from "@/lib/grupperUrl";
import { GrupperLoading, GrupperView } from "./GrupperView";

export default function GrupperPage() {
  return (
    // The fallback is the page's head and loader (`GrupperLoading`), so a
    // fresh load shows the head at once instead of a blank page.
    <Suspense fallback={<GrupperLoading />}>
      <GrupperContent />
    </Suspense>
  );
}

function GrupperContent() {
  const searchParams = useSearchParams();
  const qs = searchParams.toString() ? `?${searchParams.toString()}` : "";
  // Read as the page's starting state: from then on the page writes the
  // address, never the other way round (`lib/grupperUrl.ts`) — unless the
  // address changes to one it did not write: a link to `/grupper` followed
  // while on it (the side menu's), which starts the page over.
  const [start, setStart] = useState(() => ({ qs, n: 0, initial: readGrupperUrl(new URLSearchParams(qs)) }));
  if (qs !== start.qs) {
    setStart(grupperUrlWasWritten(qs) ? { ...start, qs } : { qs, n: start.n + 1, initial: readGrupperUrl(new URLSearchParams(qs)) });
  }
  return <GrupperView key={start.n} initial={start.initial} />;
}
