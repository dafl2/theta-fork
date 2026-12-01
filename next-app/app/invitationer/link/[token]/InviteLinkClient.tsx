"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { isThetaError } from "@theta/api-client";
import {
  useJoinViaInviteLink,
  usePublicInviteLink,
  useRegisterViaInviteLink,
} from "@/lib/hooks/useInvites";
import { useMe } from "@/lib/hooks/useConversations";
import { useMyGroups } from "@/lib/hooks/useMyGroups";
import { CenteredCard } from "@/components/CenteredCard";
import { GroupDescription } from "@/components/GroupDescription";
import { HaveAccount } from "@/components/HaveAccount";
import { SignupPrivacyNote } from "@/components/SignupPrivacyNote";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Field } from "@/components/ui/Field";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/invitations";
import auth from "@/lib/i18n/messages/auth";
import { useSubmitLock } from "@/lib/hooks/useSubmitLock";
import tree from "@/lib/i18n/messages/cSubGroupTree";
import type { InviteChainGroup } from "@theta/api-client";
import { HeldJoinNotice } from "@/components/VerificationSheet";
import { isJoinHeld, useIsJoinKept } from "@/lib/hooks/useVerification";

/**
 * THE OPEN INVITATION LINK — one page, three readers (OSO-409).
 *
 * `/invitationer/[token]` is an invitation addressed to ONE person, so it can
 * send a reader without an account straight to the signup form with their
 * address filled in. An open link is addressed to nobody, so the same page has
 * to serve all three:
 *
 *   signed in            -> "bliv medlem", one button
 *   has an account       -> log in, and come back here (above the form, OSO-1055)
 *   has no account       -> the signup form, inline
 *
 * WHAT THE SIGNUP FORM DOES NOT DO IS SIGN YOU IN, AND IT TAKES NO PASSWORD.
 * The server answers `202` and mails a link, because a link anybody may hold
 * proves no address — so the last screen here is "check your inbox", and it is
 * the SAME screen for an address that already has an account. That is
 * deliberate: the server refuses to say which it was, and a page that guessed
 * would undo it.
 *
 * The PASSWORD is set from that mail (`/login/opret-konto/<token>`), not here.
 * Whoever fills in this form is not necessarily the person whose address they
 * typed; accepting a credential from them would let a stranger pre-set the
 * password on your account and own it the moment you clicked the genuine mail
 * Theta then sent you.
 */

export default function InviteLinkClient() {
  const t = useT(m);
  const a = useT(auth);
  return (
    <Suspense fallback={<CenteredCard title={t.title}>{a.loading}</CenteredCard>}>
      <InviteLinkContent />
    </Suspense>
  );
}

function InviteLinkContent() {
  const params = useParams();
  const token = params.token as string;
  const t = useT(m);
  const a = useT(auth);

  // NO `useTitle` HERE. The route has `generateMetadata` now, which renders
  // "Du er inviteret til {gruppe}" as the real <title>; `useTitle` writes
  // `document.title` from an effect on mount and would overwrite that generic
  // again the moment the page hydrated. The hook exists for routes with no
  // server metadata of their own — this is no longer one of them.

  const { data: me, isPending: mePending } = useMe();
  const linkQuery = usePublicInviteLink(token);
  const join = useJoinViaInviteLink(token);
  // A double click on "Bliv medlem" joined twice; the second answered 500.
  const lock = useSubmitLock();
  const register = useRegisterViaInviteLink(token);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const [sent, setSent] = useState(false);
  /** What the join answered: the parents it also joined (OSO-1495), or `null` before. */
  const [joined, setJoined] = useState<{ alsoJoined: InviteChainGroup[] } | null>(null);

  const groupName = linkQuery.data?.groupName ?? "";
  const groupSlug = linkQuery.data?.groupSlug ?? "";
  // OSO-1577: kept on an earlier visit, or by the signup this link started.
  const kept = useIsJoinKept(groupSlug || null);
  // What the group says about itself, under the heading that asks you to
  // join it — before you do (OSO-1233).
  const descriptionHtml = linkQuery.data?.groupDescriptionHtml;
  const tt = useT(tree);
  /**
   * OSO-1495 (D9): the parents a members-only sub-group's link also joins,
   * root first. Said before anybody commits to anything. `?? []` for a
   * backend from before the field.
   */
  const alsoJoins = linkQuery.data?.alsoJoins ?? [];
  const parentsLine =
    alsoJoins.length > 0 ? (
      <p className="text-sm text-foreground mb-4">{tt.alsoJoins(alsoJoins.map((g) => g.name))}</p>
    ) : null;
  const about = descriptionHtml ? (
    <GroupDescription
      name={groupName}
      html={descriptionHtml}
      className="mb-4 rounded-xl bg-surface-2 px-4 py-3"
    />
  ) : null;

  /**
   * IS THE READER ALREADY IN? (OSO-580)
   *
   * Only asked of somebody signed in — for a signed-out visitor this read is a
   * 401 and there is no membership to have. `useMyGroups` walks every page, so
   * a `slug` miss is an answer and not a "not on this page".
   */
  const { data: myGroups, isPending: groupsPending } = useMyGroups({ enabled: !!me });
  const alreadyMember = !!me && (myGroups ?? []).some((g) => g.slug === groupSlug);

  if (linkQuery.isPending || mePending || (!!me && groupsPending))
    return <CenteredCard title={t.title}>{a.loading}</CenteredCard>;

  /**
   * A REVOKED LINK AND A LINK THAT NEVER EXISTED ARE THE SAME SCREEN, because
   * they are the same `404` — see the route. Naming the group here would hand
   * a stranger the fact that revoking was meant to take away.
   */
  if (linkQuery.isError) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">{t.invalidLinkHeading}</h1>
        <p className="text-sm text-muted-foreground">
          {t.invalidLink}
        </p>
      </CenteredCard>
    );
  }

  if (joined) {
    // OSO-1495: parents joined too are named. The card stays put either way (WCAG 2.2.1).
    const parents = [...joined.alsoJoined].reverse().map((g) => g.name);
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">{t.welcome}</h1>
        <p className="text-sm text-muted-foreground mb-6">
          {parents.length > 0
            ? tt.nowMemberOfAll([groupName, ...parents])
            : t.nowMember(<strong className="text-foreground">{groupName}</strong>)}
        </p>
        <Button asChild className="w-full">
          <Link href={`/grupper/${groupSlug}`}>{tt.goTo(groupName)}</Link>
        </Button>
      </CenteredCard>
    );
  }

  if (sent) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">{a.checkEmail}</h1>
        <p className="text-sm text-muted-foreground">
          {t.emailSent(<strong className="text-foreground">{email}</strong>, groupName)}
        </p>
        <p className="text-xs text-subtle-foreground mt-4">
          {t.hadAccount}
        </p>
      </CenteredCard>
    );
  }

  /* --------------------------------------------- signed in, already in */

  /**
   * A LINK RE-FOLLOWED IS NOT A REQUEST TO JOIN (OSO-580).
   *
   * An open invitation link is the way a lot of members first reached Theta, so
   * it is also what they bookmark, keep on a home screen, or click again out of
   * the original mail. Coming back to it signed out sends them through
   * `/login?redirect=` and straight back here — by design, that is what the
   * "log in, and come back here" branch promises. What was missing is this
   * check, so a member of two months was asked to join a group she was already
   * in, every single time she logged in.
   *
   * SAID, NOT SILENTLY REDIRECTED. Bouncing someone off a link they chose to
   * click leaves them unsure whether it worked at all; the sentence answers the
   * question the click asked, and the button is the thing they wanted.
   */
  if (alreadyMember) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">
          {t.alreadyMember(groupName)}
        </h1>
        <p className="text-sm text-muted-foreground mb-6">
          {t.nothingMore}
        </p>
        <Button asChild className="w-full">
          <Link href={`/grupper/${groupSlug}`}>{t.goToGroup}</Link>
        </Button>
      </CenteredCard>
    );
  }

  /* ------------------------------------------------- already signed in */

  if (me) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">
          {t.joinGroup(groupName)}
        </h1>
        {about}
        {parentsLine}
        <p className="text-sm text-muted-foreground mb-6">
          {t.signedInAs(<strong className="text-foreground">{me.name}</strong>)}
        </p>

        {error && (
          <p role="alert" className="text-sm text-destructive bg-destructive-muted rounded-lg px-3 py-2 mb-4">
            {error}
          </p>
        )}

        {held || kept ? <HeldJoinNotice fresh={held} /> : (
        <Button
          type="button"
          className="w-full"
          disabled={join.isPending}
          onClick={() => {
            setError(null);
            lock(() =>
              join.mutateAsync(undefined, {
                onSuccess: (result) => {
                  const alsoJoined = result.alsoJoined ?? [];
                  // The card waits for the click (WCAG 2.2.1).
                  setJoined({ alsoJoined });
                },
                onError: (err) =>
                  // OSO-1577: kept until verified, which is not a refusal.
                  isJoinHeld(err)
                    ? setHeld(true)
                    : setError(isThetaError(err, "forbidden") ? t.noAccess : a.somethingWentWrong),
              }),
            );
          }}
        >
          {join.isPending ? a.oneMoment : a.join}
        </Button>
        )}
      </CenteredCard>
    );
  }

  /* ------------------------------------------------------- signing up */

  return (
    <CenteredCard>
      <h1 className="text-xl font-semibold text-foreground mb-3">
        {t.invitedTo(groupName)}
      </h1>
      {about}
      {parentsLine}
      <HaveAccount here={`/invitationer/link/${token}`} />
      <p className="text-sm text-muted-foreground mb-6">
        {t.createAccountToJoin}
      </p>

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
            {
              firstName: firstName.trim(),
              lastName: lastName.trim(),
              email: email.trim(),
            },
            {
              onSuccess: () => setSent(true),
              onError: (err) => {
                if (isThetaError(err, "notFound")) {
                  setError(t.linkGone);
                  return;
                }
                setError(
                  isThetaError(err, "validationFailed")
                    ? t.checkFields
                    : a.somethingWentWrong,
                );
              },
            },
          );
        }}
      >
        {/* TWO FIELDS, the same as the invited signup form (OSO-430): the
            halves are what the database stores, and "at least two words" in
            one box is a rule a double first name can only satisfy by lying
            about where its boundary is. */}
        <div className="flex gap-3">
          <Field label={a.firstNames} className="flex-1">
            {(field) => (
              <Input
                {...field}
                type="text"
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
              />
            )}
          </Field>
          <Field label={a.lastNames} className="flex-1">
            {(field) => (
              <Input
                {...field}
                type="text"
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
              />
            )}
          </Field>
        </div>
        <p className="text-xs text-subtle-foreground">
          {a.realNameHint}
        </p>
        <Field label={a.email}>
          {(field) => (
            <Input
              {...field}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          )}
        </Field>
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? a.sending : a.continue}
        </Button>
        {/* NO PASSWORD FIELD, and it is not an omission — see the note at the
            top of this file. The credential is chosen from the mailed link, by
            the one party the address has been proved to. */}
        <p className="text-xs text-subtle-foreground">{t.passwordByEmail}</p>
        <SignupPrivacyNote />
      </form>
    </CenteredCard>
  );
}
