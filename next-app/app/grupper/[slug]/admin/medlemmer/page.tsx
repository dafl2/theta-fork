"use client";

import { Suspense, use } from "react";
import { MembersBody } from "./MembersBody";

// useSearchParams needs a Suspense boundary or the route fails static
// prerendering — same shape as app/grupper/opret/page.tsx.
export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={null}>
      <MembersBody slug={use(params).slug} />
    </Suspense>
  );
}
