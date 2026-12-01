"use client";

import { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { isThetaError } from "@theta/api-client";
import { activateAccount } from "@/lib/api/session";
import { meKey } from "@/lib/hooks/useCurrentUser";
import { useTitle } from "@/lib/hooks/useTitle";
import { useAdoptAccountLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/auth";
import { CenteredCard } from "@/components/CenteredCard";

export default function ActivateAccountPage() {
  const t = useT(m);
  useTitle(t.activateTitle);
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const adopt = useAdoptAccountLocale();
  // A message KEY, not text: the effect below must not depend on the locale.
  const [error, setError] = useState<"invalidActivationLink" | "linkGone" | "couldNotActivate" | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function activate() {
      /**
       * THE ALPHANUMERIC GUARD IS GONE WITH THE PATH. The token travelled in
       * the URL before, so the client screened it to keep junk out of a path
       * segment; `POST /registrations/activate` takes it in the BODY (§2.1),
       * where it is validated against the schema and where it does not end up
       * in an access log or a `Referer`. All that is left to check is that
       * there is one.
       */
      if (!token) {
        setError("invalidActivationLink");
        setLoading(false);
        return;
      }

      try {
        // Confirms the token, activates the account AND signs it in, so the
        // redirect lands on the feed rather than on a login wall.
        const me = await activateAccount(token);
        // The account speaks another language: load the feed anew in it (OSO-1166).
        if (adopt(me.locale)) return window.location.replace("/feed");
        await queryClient.invalidateQueries({ queryKey: meKey });
        router.replace("/feed");
      } catch (err) {
        /**
         * AN UNKNOWN, SPENT OR EXPIRED TOKEN IS THE SAME `410 gone`, and the
         * sentence below is deliberately the same for all three — telling them
         * apart would say which guesses were once real.
         */
        setError(
          isThetaError(err, "gone")
            ? "linkGone"
            : "couldNotActivate",
        );
        setLoading(false);
      }
    }

    activate();
  }, [token, router, queryClient, adopt]);

  return (
    <CenteredCard cardClassName="text-center">
          {loading && (
            <>
              <h1 className="text-xl font-semibold text-foreground mb-3">
                {t.activating}
              </h1>
              <p className="text-sm text-muted-foreground">{t.pleaseWait}</p>
            </>
          )}

          {error && (
            <>
              <h1 className="text-xl font-semibold text-foreground mb-3">
                {t.activationFailed}
              </h1>
              <p className="text-sm text-destructive bg-red-50 dark:bg-red-950 rounded-lg px-3 py-2 mb-6">
                {t[error]}
              </p>
              <Link
                href="/login"
                className="text-sm text-primary hover:text-primary-hover font-medium transition-colors"
              >
                {t.goToLogin}
              </Link>
            </>
          )}
        </CenteredCard>
  );
}
