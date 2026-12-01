"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isThetaError } from "@theta/api-client";
import { CenteredCard } from "@/components/CenteredCard";
import { GroupInitial } from "@/components/GroupInitial";
import { Button } from "@/components/ui/Button";
import { previewGroupCreation, redeemGroupCreation, type GroupCreationPreview } from "@/lib/api/session";
import { useTitle } from "@/lib/hooks/useTitle";
import { useAdoptAccountLocale, useT } from "@/lib/i18n/client";
import { LAUNCH_CREATE_PATH } from "@/lib/standalonePages";
import auth from "@/lib/i18n/messages/auth";
import m from "@/lib/i18n/messages/launchCreate";
import { safeRedirect } from "@/app/login/redirect";
import { meKey } from "@/lib/hooks/useConversations";
import { HeldGroupCreation } from "../../HeldGroupCreation";

/**
 * WHERE THE LAUNCH PAGE'S CONFIRM MAIL LANDS (OSO-1500). A BUTTON, NOT A
 * REDIRECT, as `EventSignupConfirm`: a mail scanner opens every link before
 * the person does, and a page that confirmed on load would make the group and
 * send the invitations on the scanner's behalf.
 *
 * Above the button, what the press will make (OSO-1502, Niels): the group as
 * a card, read back from the request without spending it. A link already
 * spent or expired says so at once. If the read fails otherwise, the button
 * still works: the card is help, not a gate.
 *
 * The press activates a new account or signs an existing one in and creates
 * the group; then a full load onto its share view (OSO-1555; the session is
 * new). The launch page's code does the same on the device the form was
 * filled in on.
 */
export function GroupCreationConfirm({ token }: { token: string }) {
  const t = useT(m);
  const a = useT(auth);
  useTitle(t.title);
  const adopt = useAdoptAccountLocale();
  const [error, setError] = useState<string | null>(null);
  const [spent, setSpent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [held, setHeld] = useState(false);
  const queryClient = useQueryClient();
  const preview = useQuery({
    queryKey: ["group-creation-preview", token],
    queryFn: () => previewGroupCreation(token),
    // No retries: on bad Wi-Fi the button would wait out the backoff, and the
    // summary is help, not a gate. A failed read shows the plain button.
    retry: false,
    staleTime: Infinity,
  });
  const gone = spent || isThetaError(preview.error, "gone");

  async function confirm() {
    setError(null);
    setLoading(true);
    try {
      const { user, redirect } = await redeemGroupCreation(token);
      adopt(user.locale);
      window.location.replace(safeRedirect(redirect));
    } catch (err) {
      // OSO-1577: confirmed and signed in; the community waits for its creator to be verified.
      if (isThetaError(err, "groupCreationHeld")) {
        void queryClient.invalidateQueries({ queryKey: meKey });
        setHeld(true);
        return;
      }
      if (isThetaError(err, "gone")) setSpent(true);
      setError(
        isThetaError(err, "gone")
          ? t.linkGone
          : isThetaError(err, "rateLimited")
            ? a.rateLimited
            : a.somethingWentWrong,
      );
      setLoading(false);
    }
  }

  const request = preview.data;

  if (held) {
    return (
      // The launch page's own frame: the step is a card already.
      <main className="min-h-dvh bg-ground">
        <div className="mx-auto w-full max-w-lg px-4 pt-14 pb-10">
          <HeldGroupCreation groupName={request?.groupName ?? ""} />
        </div>
      </main>
    );
  }

  return (
    <CenteredCard>
      <h1 className="mb-4 text-xl font-semibold text-foreground">{request ? t.confirmHeading : t.title}</h1>
      {(error || (gone && !spent)) && (
        <p role="alert" className="mb-4 rounded-lg bg-destructive-muted px-3 py-2 text-sm text-destructive">
          {error ?? t.linkGone}
        </p>
      )}
      {gone ? (
        <Button asChild variant="outline" size="lg" className="w-full">
          <Link href={LAUNCH_CREATE_PATH}>{t.startOver}</Link>
        </Button>
      ) : (
        <>
          {request ? (
            <Summary request={request} />
          ) : preview.isPending ? (
            <div aria-hidden className="mb-4 h-40 animate-pulse rounded-card bg-surface-2" />
          ) : (
            <p className="mb-4 text-sm text-muted-foreground">{t.confirmIntro}</p>
          )}
          <Button type="button" size="lg" className="w-full" onClick={confirm} disabled={loading || preview.isPending}>
            {loading ? t.confirming : t.confirm}
          </Button>
        </>
      )}
    </CenteredCard>
  );
}

/** The group as its card will look. */
function Summary({ request }: { request: GroupCreationPreview }) {
  const t = useT(m);
  const privacy = { secret_group: t.secret, private_group: t.private, public_group: t.public }[request.privacyLevel];
  return (
    <div className="mb-5 overflow-hidden rounded-card border border-border bg-surface text-left">
      <GroupInitial id={nameSeed(request.groupName)} name={request.groupName} cover className="aspect-[3/1] w-full text-4xl font-bold" />
      <div className="p-3">
        <h2 className="break-words font-semibold text-foreground">{request.groupName}</h2>
        <p className="mt-1">
          <span className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[0.6875rem] font-medium text-muted-foreground">
            {privacy}
          </span>
        </p>
        {request.groupDescription && (
          <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-sm text-muted-foreground">{request.groupDescription}</p>
        )}
      </div>
    </div>
  );
}

/**
 * The group has no id until it is created, and `GroupInitial`'s colour comes
 * from one: a stable number from the name, so the preview does not flicker
 * between colours. The real group may land on another colour.
 */
function nameSeed(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) | 0;
  return Math.abs(h);
}
