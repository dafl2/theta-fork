"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { isThetaError } from "@theta/api-client";
import { redeemPasswordReset } from "@/lib/api/session";
import { meKey } from "@/lib/hooks/useCurrentUser";
import { useTitle } from "@/lib/hooks/useTitle";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { Field } from "@/components/ui/Field";
import { useAdoptAccountLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/auth";
import { AUTH_HEADING, AUTH_INTRO, AuthCard, buttonClass, errorClass } from "@/app/login/AuthCard";

export default function PasswordResetPage() {
  const t = useT(m);
  useTitle(t.resetPasswordHeading);
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  /** The account speaks another language: "Fortsæt" loads the feed anew in it (OSO-1166). */
  const [fullLoad, setFullLoad] = useState(false);
  const adopt = useAdoptAccountLocale();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (password !== passwordConfirm) {
      setError(t.passwordsDiffer);
      return;
    }

    if (password.length < 10) {
      setError(t.passwordTooShort);
      return;
    }

    // The token goes in the BODY now (§2.1), not in a path segment, so the
    // alphanumeric screen that kept it URL-safe has nothing left to protect.
    if (!token) {
      setError(t.invalidResetLink);
      return;
    }

    setLoading(true);

    try {
      /**
       * REDEEMING ANSWERS A SIGNED-IN SESSION, so the screen below lands on
       * the feed rather than sending somebody who has just proved they own the
       * address back to a login form. EVERY OTHER SESSION IS REVOKED: a reset
       * is what somebody does when they think they are compromised, and
       * leaving the attacker's session alive makes it theatre.
       */
      const me = await redeemPasswordReset(token, password);
      // Before `GET /me` hears it, or the reload would lose this screen (OSO-1166).
      setFullLoad(adopt(me.locale));
      await queryClient.invalidateQueries({ queryKey: meKey });
      setSuccess(true);
    } catch (err) {
      // Unknown, spent and expired are ONE `410` — see the activation page.
      if (isThetaError(err, "gone")) {
        setError(t.resetLinkGone);
      } else if (isThetaError(err, "validationFailed")) {
        setError(err.fields[0]?.message ?? t.passwordRejected);
      } else {
        setError(t.couldNotReset);
      }
      setLoading(false);
    }
  }

  if (success) {
    return (
      <AuthCard>
        <h1 className={AUTH_HEADING}>{t.passwordChanged}</h1>
        <p className={AUTH_INTRO}>{t.passwordChangedIntro}</p>
        <button
          type="button"
          onClick={() => (fullLoad ? window.location.replace("/feed") : router.replace("/feed"))}
          className={`${buttonClass} mt-8`}
        >
          {t.continueToTheta}
        </button>
      </AuthCard>
    );
  }

  return (
    <AuthCard back={{ href: "/login" }}>
      <h1 className={AUTH_HEADING}>{t.newPasswordHeading}</h1>
      <p className={AUTH_INTRO}>{t.newPasswordIntro}</p>
      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {/* Named above each field, not by a placeholder that goes as you type (WCAG 3.3.2). */}
        <Field label={t.newPassword}>
          {(field) => (
            <PasswordInput
              {...field}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={10}
            />
          )}
        </Field>
        <Field label={t.confirmPassword}>
          {(field) => (
            <PasswordInput
              {...field}
              autoComplete="new-password"
              value={passwordConfirm}
              onChange={(e) => setPasswordConfirm(e.target.value)}
              revealLabel={t.showRepeatedPassword}
              required
              minLength={10}
            />
          )}
        </Field>
        {error && (
          <p role="alert" className={errorClass}>
            {error}
          </p>
        )}
        <button type="submit" disabled={loading} className={buttonClass}>
          {loading ? t.resetting : t.resetPasswordHeading}
        </button>
      </form>
    </AuthCard>
  );
}
