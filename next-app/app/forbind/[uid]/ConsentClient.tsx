"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CenteredCard } from "@/components/CenteredCard";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import {
  answerConsent,
  ConnectError,
  fetchConsentDetails,
  interactionUrl,
  leaveTo,
} from "@/lib/api/connect";
import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import auth from "@/lib/i18n/messages/auth";
import m from "@/lib/i18n/messages/connect";

/**
 * The reader's "yes" or "no" to a connected app. Both answers, and the case
 * where this is not a consent step at all, end in a FULL navigation (`leaveTo`)
 * — back into the provider, which redirects on to the app.
 *
 * `CenteredCard` in every branch, never behind a wrapper: see its header.
 */
export function ConsentClient({ uid }: { uid: string }) {
  const t = useT(m);
  const a = useT(auth);
  const router = useRouter();
  useTitle(t.title);

  const details = useQuery({
    queryKey: ["oidc-interaction", uid],
    queryFn: () => fetchConsentDetails(uid),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const [leaving, setLeaving] = useState(false);
  // An app's logo is its own URL and may not answer; the initial tile stands in.
  const [logoBroken, setLogoBroken] = useState(false);
  const answer = useMutation({
    mutationFn: (choice: "confirm" | "abort") => answerConsent(uid, choice),
    onSuccess: ({ redirectTo }) => {
      setLeaving(true);
      leaveTo(redirectTo);
    },
  });

  const status = details.error instanceof ConnectError ? details.error.status : null;
  const next = details.data?.next;
  useEffect(() => {
    // Not (or no longer) a consent step for this reader: the provider decides.
    if (next === "continue") leaveTo(interactionUrl(uid));
    // The session is gone (the cookie the middleware checks is still there).
    if (status === 401) router.replace(`/login?redirect=${encodeURIComponent(`/forbind/${uid}`)}`);
  }, [next, status, uid, router]);

  if (details.isError && status !== 401) {
    const expired = status === 404;
    return (
      <CenteredCard>
        <div className="text-center">
          <h1 className="text-xl font-semibold text-foreground mb-3">
            {expired ? t.expiredHeading : a.somethingWentWrong}
          </h1>
          <p className="text-sm text-muted-foreground">{expired ? t.expired : t.failed}</p>
        </div>
      </CenteredCard>
    );
  }

  const ready = details.data?.next === "consent" ? details.data : null;
  if (!ready?.app || !ready.user) {
    return (
      <CenteredCard title={t.title}>
        <p className="text-sm text-muted-foreground text-center">{a.loading}</p>
      </CenteredCard>
    );
  }

  const { app, user, scopes = [] } = ready;
  const busy = answer.isPending || leaving;

  return (
    <CenteredCard>
      <div className="flex flex-col items-center text-center">
        {app.logoUrl && !logoBroken ? (
          <img
            src={app.logoUrl}
            alt={app.name}
            onError={() => setLogoBroken(true)}
            className="h-16 w-16 rounded-2xl border border-border bg-surface-2 object-contain"
          />
        ) : (
          <div
            aria-hidden
            className="h-16 w-16 rounded-2xl bg-primary text-primary-foreground flex items-center justify-center text-2xl font-semibold"
          >
            {app.name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <h1 className="mt-4 text-xl font-semibold text-foreground">{app.name}</h1>
        {app.description && <p className="mt-1 text-sm text-muted-foreground">{app.description}</p>}
      </div>

      <p className="mt-6 text-sm font-medium text-foreground">{t.wantsTo(app.name)}</p>
      <ul className="mt-3 space-y-2">
        {scopes.map((s) => (
          <li
            key={s.scope}
            className="flex items-start gap-3 rounded-xl bg-surface-2 px-3 py-2.5 text-sm text-foreground"
          >
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              fill="currentColor"
              className="mt-0.5 h-4 w-4 shrink-0 text-primary"
            >
              <path
                fillRule="evenodd"
                d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0l-3.5-3.5a1 1 0 1 1 1.4-1.4l2.8 2.8 6.8-6.8a1 1 0 0 1 1.4 0Z"
                clipRule="evenodd"
              />
            </svg>
            <span>{s.label}</span>
          </li>
        ))}
      </ul>

      <div className="mt-5 flex items-center gap-2 text-xs text-muted-foreground">
        <Avatar url={user.avatarUrl} name={user.name} alt="" size="xs" />
        <span>{t.signedInAs(user.name)}</span>
      </div>

      {answer.isError && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {t.failed}
        </p>
      )}

      <div className="mt-6 flex gap-3">
        <Button
          variant="secondary"
          size="lg"
          className="flex-1"
          disabled={busy}
          onClick={() => answer.mutate("abort")}
        >
          {t.deny}
        </Button>
        <Button size="lg" className="flex-1" disabled={busy} onClick={() => answer.mutate("confirm")}>
          {busy && answer.variables === "confirm" ? t.wait : t.allow}
        </Button>
      </div>
      <p className="mt-4 text-center text-xs text-muted-foreground">{t.returnAfter(app.name)}</p>
    </CenteredCard>
  );
}
