"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchConnectingApp } from "@/lib/api/connect";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/connect";
import { safeRedirect } from "./redirect";

export type ConnectingApp = { name: string; description: string | null; logoUrl: string | null };

/**
 * The app a sign-in is on its way to, when `/login` was reached from one: a
 * connected app sent the reader to Theta's OIDC provider, which sends a
 * signed-out reader here with `?redirect=/forbind/<uid>` (backend
 * `src/modules/interop/oidc/interactions.ts`). Null otherwise — and while it
 * loads, or when the sign-in request has expired: the page is then the plain
 * login it always was.
 */
export function useConnectingApp(redirect: string | null): ConnectingApp | null {
  const uid = /^\/forbind\/([^/?#]+)\/?$/.exec(safeRedirect(redirect))?.[1] ?? null;
  const query = useQuery({
    queryKey: ["oidc-interaction-app", uid],
    queryFn: () => fetchConnectingApp(decodeURIComponent(uid!)),
    enabled: uid !== null,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return uid ? (query.data?.app ?? null) : null;
}

/** Above the login form: where the reader is going, and why Theta asks them to sign in. */
export function ConnectingAppNotice({ app }: { app: ConnectingApp }) {
  const t = useT(m);
  // An app's logo is its own URL and may not answer; the initial tile stands in.
  const [logoBroken, setLogoBroken] = useState(false);
  return (
    <div className="mb-5 sm:mb-6 rounded-xl bg-surface-2 border border-border p-3 sm:p-4">
      <div className="flex items-center gap-3">
        {app.logoUrl && !logoBroken ? (
          <img
            src={app.logoUrl}
            alt=""
            onError={() => setLogoBroken(true)}
            className="h-10 w-10 shrink-0 rounded-xl border border-border bg-surface object-contain"
          />
        ) : (
          <div
            aria-hidden
            className="h-10 w-10 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center text-lg font-semibold"
          >
            {app.name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{t.onTheWayTo}</p>
          <p className="text-base font-semibold text-foreground truncate">{app.name}</p>
        </div>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{t.whySignIn(app.name)}</p>
    </div>
  );
}
