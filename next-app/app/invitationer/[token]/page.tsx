"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { isThetaError, type InviteChainGroup } from "@theta/api-client";
import {
  useAcceptInvite,
  useDeclineInvite,
  usePublicInvite,
} from "@/lib/hooks/useInvites";
import { useMe } from "@/lib/hooks/useConversations";
import { useTitle } from "@/lib/hooks/useTitle";
import { CenteredCard } from "@/components/CenteredCard";
import { GroupDescription } from "@/components/GroupDescription";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/invitations";
import auth from "@/lib/i18n/messages/auth";
import tree from "@/lib/i18n/messages/cSubGroupTree";
import { BUTTON_EDGE } from "@/components/ui/forcedColors";
import { HeldJoinNotice } from "@/components/VerificationSheet";
import { isJoinHeld } from "@/lib/hooks/useVerification";

/**
 * `GET /invites/token/{token}` says the group's NAME, SLUG and DESCRIPTION and
 * the address it was sent to — nothing about its privacy or its size. The
 * description is shown under the question, so the invitee can tell what they
 * are saying yes to before they say it (OSO-1233). A SPENT invitation
 * is `410 gone` and an unknown token is `404`, and telling those two apart is
 * deliberate and safe: a spent token buys its holder the sentence "already
 * used" and not one byte about the group. The one exception (OSO-1211): a
 * signed-in active member of the group, following their own used invitation
 * again, gets the group back with `alreadyMember` and is shown the way in.
 *
 * The decline path writes `declined_at` and NEVER `accepted_at` (quirk A3: the
 * plugin called `invite.accept!` on the decline path, so every refusal was
 * recorded as an acceptance).
 *
 * SIGNED IN, IT NEVER SENDS THE READER TO /login: the app opens this page in
 * its WebView (OSO-1055), and a WebView on /login is a lost session there —
 * the app logs out. Signed in as somebody other than the invitation's
 * address, the page shows the server's refusal instead.
 */

export default function InvitationPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <InvitationContent />
    </Suspense>
  );
}

function LoadingState() {
  const t = useT(m);
  const a = useT(auth);
  return (
    <CenteredCard title={t.title}>
      <p className="text-sm text-muted-foreground text-center">{a.loading}</p>
    </CenteredCard>
  );
}

function InvitationContent() {
  const router = useRouter();
  const params = useParams();
  const token = params.token as string;
  const t = useT(m);
  const a = useT(auth);
  useTitle(t.title);

  const [outcome, setOutcome] = useState<"accepted" | "declined" | null>(null);
  /** OSO-1495: the parents the accept also joined, root first. */
  const [alsoJoined, setAlsoJoined] = useState<InviteChainGroup[]>([]);
  /** The group the accept joined, from its answer: the card's way on. */
  const [joinedSlug, setJoinedSlug] = useState<string | null>(null);
  const tt = useT(tree);
  const [error, setError] = useState<string | null>(null);
  const [held, setHeld] = useState(false);

  const inviteQuery = usePublicInvite(token);
  const { data: me, isPending: mePending } = useMe();
  const accept = useAcceptInvite(token);
  const decline = useDeclineInvite(token);
  const invite = inviteQuery.data;
  const groupName = invite?.groupName ?? "";
  const acting = accept.isPending || decline.isPending;
  /**
   * ONE ANSWER PER INVITATION. A quick double click lands its second click
   * before `disabled={acting}` has rendered; the second POST found the
   * invitation spent, and since `mutate` keeps only the latest call's
   * callbacks, its error replaced the outcome with "Noget gik galt" over
   * buttons that still worked. Cleared on an error, so the reader can retry.
   */
  const answering = useRef(false);

  useEffect(() => {
    // A brand-new account has no session to accept WITH, so the signup screen
    // is where the token is redeemed.
    if (!mePending && !me && invite && !invite.isExistingUser) {
      router.replace(`/login/opret-konto?invite=${token}`);
    }
  }, [invite, token, router, me, mePending]);

  /** Signed in as somebody else — the one place a 403 is right on a token path. */
  function handleError(err: unknown) {
    // OSO-1577: kept until verified, which is not a refusal.
    if (isJoinHeld(err)) {
      setHeld(true);
      return;
    }
    // The server says which: another address's invitation, or a group that will not have you.
    if (me && isThetaError(err, "forbidden")) {
      setError(err.message);
      return;
    }
    if (isThetaError(err, "forbidden") || isThetaError(err, "unauthenticated")) {
      router.push(`/login?redirect=${encodeURIComponent(`/invitationer/${token}`)}`);
      return;
    }
    setError(a.somethingWentWrong);
  }

  function handleAccept() {
    if (answering.current) return;
    answering.current = true;
    setError(null);
    accept.mutate(undefined, {
      onSuccess: (result) => {
        const parents = result.alsoJoined ?? [];
        setAlsoJoined(parents);
        setJoinedSlug(result.group.slug);
        // The card waits for the click, never moves on by itself: a reader,
        // and a screen reader, gets to finish it (WCAG 2.2.1).
        setOutcome("accepted");
      },
      onError: (err) => {
        answering.current = false;
        handleError(err);
      },
    });
  }

  function handleDecline() {
    if (answering.current) return;
    answering.current = true;
    setError(null);
    decline.mutate(undefined, {
      onSuccess: () => {
        setOutcome("declined");
      },
      onError: (err) => {
        answering.current = false;
        handleError(err);
      },
    });
  }

  /**
   * `CenteredCard` DIRECTLY, not `<LoadingState />` — see its header. The
   * wrapper is a different element type at this position from the branches
   * below, which would remount the ident and replay it the moment the invite
   * lands.
   */
  if (inviteQuery.isPending || mePending || (!me && invite && !invite.isExistingUser)) {
    return (
      <CenteredCard title={t.title}>
        <p className="text-sm text-muted-foreground text-center">{a.loading}</p>
      </CenteredCard>
    );
  }

  if (inviteQuery.isError) {
    // `410 gone` is "already used"; anything else is "not a valid link". The
    // two are told apart WITHOUT disclosing anything about the group.
    const spent = isThetaError(inviteQuery.error, "gone");
    return (
      <CenteredCard>
        <div className="text-center">
          <h1 className="text-xl font-semibold text-foreground mb-3">
            {spent ? t.inviteUsedHeading : t.invalidInviteHeading}
          </h1>
          <p className="text-sm text-muted-foreground">
            {spent ? t.inviteUsed : t.inviteInvalid}
          </p>
        </div>
      </CenteredCard>
    );
  }

  /**
   * YOUR OWN USED INVITATION, FOLLOWED AGAIN (OSO-1211). Said with a button,
   * not silently redirected, exactly as the open-link page does for a member
   * (OSO-580, `link/[token]/InviteLinkClient.tsx`).
   */
  if (invite?.alreadyMember) {
    return (
      <CenteredCard>
        <h1 className="text-xl font-semibold text-foreground mb-3">
          {t.alreadyMember(groupName)}
        </h1>
        <p className="text-sm text-muted-foreground mb-6">{t.nothingMore}</p>
        <Button asChild className="w-full">
          <Link href={`/grupper/${invite.groupSlug}`}>{t.goToGroup}</Link>
        </Button>
      </CenteredCard>
    );
  }

  if (outcome === "accepted") {
    return (
      <CenteredCard>
        <div className="text-center">
          <h1 className="text-xl font-semibold text-foreground mb-3">{t.welcome}</h1>
          <p className="text-sm text-muted-foreground mb-6">
            {alsoJoined.length > 0
              ? tt.nowMemberOfAll([groupName, ...[...alsoJoined].reverse().map((g) => g.name)])
              : t.nowMember(<strong>{groupName}</strong>)}
          </p>
          <Button asChild className="w-full">
            <Link href={`/grupper/${joinedSlug ?? invite?.groupSlug ?? ""}`}>{tt.goTo(groupName)}</Link>
          </Button>
        </div>
      </CenteredCard>
    );
  }

  if (outcome === "declined") {
    return (
      <CenteredCard>
        <div className="text-center">
          <h1 className="text-xl font-semibold text-foreground mb-3">{t.declinedHeading}</h1>
          <p className="text-sm text-muted-foreground mb-6">
            {t.declined(groupName)}
          </p>
          <Button asChild className="w-full">
            <Link href="/feed">{t.goToFeed}</Link>
          </Button>
        </div>
      </CenteredCard>
    );
  }

  return (
    <CenteredCard>
      <h1 className="text-xl font-semibold text-foreground mb-3">
        {t.invitedHeading}
      </h1>
      <p className={`text-sm text-muted-foreground ${invite?.groupDescriptionHtml ? "mb-4" : "mb-6"}`}>
        {t.invitedToGroup(<strong className="text-foreground">{groupName}</strong>)}
      </p>
      {invite?.groupDescriptionHtml && (
        <GroupDescription
          name={groupName}
          html={invite.groupDescriptionHtml}
          className="mb-6 rounded-xl bg-surface-2 px-4 py-3"
        />
      )}
      {/* OSO-1495 (D9): the parents accepting also joins, said before. */}
      {(invite?.alsoJoins?.length ?? 0) > 0 && (
        <p className="text-sm text-foreground mb-6">{tt.alsoJoins(invite!.alsoJoins.map((g) => g.name))}</p>
      )}

      {error && (
        <p className="text-sm text-destructive bg-red-50 dark:bg-red-950 rounded-lg px-3 py-2 mb-4">
          {error}
        </p>
      )}

      {held ? <HeldJoinNotice /> : (
      <div className="flex gap-3">
        <button
          onClick={handleAccept}
          disabled={acting}
          className={`flex-1 py-3 text-sm font-medium text-white bg-violet-600 ${BUTTON_EDGE} hover:bg-violet-700 rounded-xl disabled:opacity-50 transition-colors`}
        >
          {acting ? "..." : t.accept}
        </button>
        <button
          onClick={handleDecline}
          disabled={acting}
          className="flex-1 py-3 text-sm font-medium text-foreground bg-muted hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl disabled:opacity-50 transition-colors"
        >
          {t.decline}
        </button>
      </div>
      )}
    </CenteredCard>
  );
}
