"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { isThetaError } from "@theta/api-client";
import {
  useJoinViaConversationInviteLink,
  usePublicConversationInviteLink,
  useRegisterViaConversationInviteLink,
} from "@/lib/hooks/useConversationInvite";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { isJoinHeld, useMyVerification, useVerificationGate } from "@/lib/hooks/useVerification";
import { useSubmitLock } from "@/lib/hooks/useSubmitLock";
import { CenteredCard } from "@/components/CenteredCard";
import { GetTheApp } from "@/components/GetTheApp";
import { HaveAccount } from "@/components/HaveAccount";
import { MitidButton } from "@/components/MitidButton";
import { SignupPrivacyNote } from "@/components/SignupPrivacyNote";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dmInvite";
import invitations from "@/lib/i18n/messages/invitations";
import auth from "@/lib/i18n/messages/auth";

/**
 * A GROUP CONVERSATION'S INVITATION LINK — OSO-1713. A member's personal link
 * (`../../personlig/[token]/PersonalInviteClient.tsx`) with a chat in the
 * place of Theta, and its readers:
 *
 *   signed in        -> "Gå med i samtalen", then into the chat. Already in
 *                       it: straight there (D6). Not verified: the seat is
 *                       kept, and MitID from here ends in the chat (D7, D18).
 *   has an account   -> log in, and come back here
 *   has no account   -> the signup form inline; the mail's link makes the
 *                       account, and the seat waits for it (D8)
 *
 * WHAT IT SHOWS IS ALL A STRANGER MAY KNOW (D9): the chat's name, who
 * invited, and how many are in it. No message and nobody else's name or face.
 * A dead link is one screen whatever killed it (D16): revoked, its creator
 * gone, the reader removed or blocked.
 */

/**
 * "THIS BROWSER WAS TOLD THE SEAT IS KEPT", so a reload says so again instead
 * of offering the join a second time. Remembered here because the link's read
 * does not say which conversation it is to somebody outside it, so what
 * `GET /me/verification` holds cannot be matched to this link. It only counts
 * while the server still holds a seat for the reader (`keptOnServer`). Keyed
 * by a digest: the token is a way in, and is not written to storage.
 */
const heldKey = (token: string) => {
  let h = 5381;
  for (let i = 0; i < token.length; i++) h = ((h * 33) ^ token.charCodeAt(i)) >>> 0;
  return `theta:held-chat:${h.toString(36)}`;
};
const storage = () => (typeof window === "undefined" ? null : window.localStorage);

export default function ConversationInviteClient() {
  const token = useParams().token as string;
  const t = useT(m);
  const ti = useT(invitations);
  const a = useT(auth);
  const router = useRouter();

  const { data: me, isPending: mePending } = useMe();
  const link = usePublicConversationInviteLink(token);
  const join = useJoinViaConversationInviteLink(token);
  const register = useRegisterViaConversationInviteLink(token);
  // A double click must not join twice.
  const lock = useSubmitLock();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  /** Kept by this press, or (`remembered`) by one before a reload. */
  const [justHeld, setJustHeld] = useState(false);
  const [remembered] = useState(() => storage()?.getItem(heldKey(token)) === "1");
  const { readOnly: mustVerify } = useVerificationGate();
  const { data: mine } = useMyVerification(!!me && mustVerify && remembered);
  const keptOnServer = mustVerify && (mine?.heldConversationJoins?.length ?? 0) > 0;
  const held = justHeld || (remembered && keptOnServer);
  /** The link died between the read and the press. */
  const [dead, setDead] = useState(false);

  // Already seated (D6): nothing to ask, the link is the way into the chat.
  const seatedIn = me && link.data?.alreadyParticipant ? link.data.conversationId : null;
  useEffect(() => {
    if (seatedIn != null) router.replace(`/beskeder/${seatedIn}`);
  }, [seatedIn, router]);

  if (link.isPending || mePending) return <CenteredCard title={t.pageTitle}>{a.loading}</CenteredCard>;

  if (!link.data || dead) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">{ti.invalidLinkHeading}</h1>
        <p className="text-sm text-muted-foreground">{ti.invalidLink}</p>
      </CenteredCard>
    );
  }

  if (seatedIn != null || join.isSuccess) return <CenteredCard title={t.pageTitle}>{t.opening}</CenteredCard>;

  const { inviter, conversationName, participantCount } = link.data;
  const what = (
    <div className="mb-4">
      <div className="flex items-center gap-3">
        {inviter && <Avatar url={inviter.avatar.medium} name={inviter.name} alt="" size="lg" />}
        <h1 className="text-xl font-semibold text-foreground">{t.invitedToChat(inviter?.name ?? null, conversationName)}</h1>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">{t.peopleIn(participantCount)}</p>
    </div>
  );
  const here = `/invitationer/samtale/${token}`;

  if (me) {
    return (
      <CenteredCard>
        {what}
        {error && (
          <p role="alert" className="text-sm text-destructive bg-destructive-muted rounded-lg px-3 py-2 mb-4">
            {error}
          </p>
        )}
        {held ? (
          // Kept until verified. MitID from here comes back to the chat itself (`/verificer`).
          <div className="space-y-3">
            <div role="status" className="rounded-lg bg-success-muted px-3 py-2 text-sm text-success-muted-foreground">
              <p className="font-semibold">{t.heldTitle}</p>
              <p>{t.heldBody}</p>
            </div>
            <MitidButton returnTo={here} />
          </div>
        ) : (
          <Button
            type="button"
            className="w-full"
            disabled={join.isPending}
            onClick={() => {
              setError(null);
              lock(() =>
                join.mutateAsync(undefined, {
                  onSuccess: ({ conversationId }) => {
                    storage()?.removeItem(heldKey(token));
                    router.push(`/beskeder/${conversationId}`);
                  },
                  onError: (err) => {
                    if (isJoinHeld(err)) {
                      storage()?.setItem(heldKey(token), "1");
                      setJustHeld(true);
                    }
                    else if (isThetaError(err, "notFound")) setDead(true);
                    // The one refusal with a reason: it names nobody.
                    else if (isThetaError(err, "validationFailed")) setError(t.full);
                    else setError(a.somethingWentWrong);
                  },
                }),
              );
            }}
          >
            {join.isPending ? a.oneMoment : t.join}
          </Button>
        )}
      </CenteredCard>
    );
  }

  if (sent) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">{a.checkEmail}</h1>
        <p className="text-sm text-muted-foreground">{t.emailSent(email)}</p>
        <p className="text-xs text-subtle-foreground mt-4">{t.hadAccount}</p>
        <GetTheApp />
      </CenteredCard>
    );
  }

  return (
    <CenteredCard>
      {what}
      <HaveAccount here={here} />
      <p className="text-sm text-muted-foreground mb-4">{t.signUpIntro}</p>

      {error && (
        <p role="alert" className="text-sm text-destructive bg-destructive-muted rounded-lg px-3 py-2 mb-4">
          {error}
        </p>
      )}

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          register.mutate(
            { firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim() },
            {
              onSuccess: () => setSent(true),
              onError: (err) =>
                setError(
                  isThetaError(err, "notFound")
                    ? ti.linkGone
                    : isThetaError(err, "validationFailed")
                      ? ti.checkFields
                      : a.somethingWentWrong,
                ),
            },
          );
        }}
      >
        <div className="flex gap-3">
          <Input
            type="text"
            placeholder={a.firstNames}
            aria-label={a.firstNames}
            autoComplete="given-name"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            required
          />
          <Input
            type="text"
            placeholder={a.lastNames}
            aria-label={a.lastNames}
            autoComplete="family-name"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            required
          />
        </div>
        <p className="text-xs text-subtle-foreground">{a.realNameHint}</p>
        <Input
          type="email"
          placeholder={a.email}
          aria-label={a.email}
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? a.sending : a.continue}
        </Button>
        <p className="text-xs text-subtle-foreground">{ti.passwordByEmail}</p>
        <SignupPrivacyNote />
      </form>

      <GetTheApp />
    </CenteredCard>
  );
}
