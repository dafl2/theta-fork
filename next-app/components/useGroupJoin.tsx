"use client";

import { useState, type ReactNode } from "react";
import { errorText } from "@/lib/errors";
import { useSignedIn } from "@/lib/hooks/useSignedIn";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useJoinGroup } from "@/lib/hooks/useMembers";
import { ApplicationModal } from "./ApplicationModal";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cPost";
import { isJoinHeld, useIsJoinKept } from "@/lib/hooks/useVerification";

/**
 * WHERE A NON-MEMBER STANDS WITH A GROUP, AND THE ONE BUTTON THAT CHANGES IT
 * — shared by `PostJoinPrompt` (a refused react or comment) and the page a
 * non-member lands on from a private event's link (`EventMembersOnly`), so
 * the two cannot disagree about who may join, what the button says, or when
 * the application questions are asked.
 *
 * Every branch comes from the server's own verdicts (`can.join`,
 * `viewerMembership.status`, D11), never from a guess about who may join.
 *
 *   member     already an active member
 *   joined     just joined, and the membership is active
 *   requested  an application is waiting (just sent, or from before)
 *   join       may join or apply — `start` does it
 *   login      signed out
 *   refused    signed in and may not join (banned, expelled)
 *   loading    the group document has not arrived, or the read failed
 */
export type GroupJoinState =
  | "member"
  | "joined"
  | "requested"
  | "join"
  | "login"
  | "refused"
  | "loading";

export function useGroupJoin(groupRef: string): {
  group: ReturnType<typeof useV1Group>["data"];
  state: GroupJoinState;
  /** "Bliv medlem" (an invited person too), "Anmod om medlemskab", or the pending form. */
  joinLabel: string;
  pending: boolean;
  /** Join, or open the application form when the group asks questions. */
  start: () => void;
  /** The refusal of the last attempt, for when the form is not open. */
  failure: string | null;
  /** The join is kept until the person is verified (OSO-1577): draw `HeldJoinStatus`, not `failure`. */
  held: boolean;
  /** Kept by the press just made, not from an earlier visit: pass it to `HeldJoinStatus` as `fresh`. */
  heldFresh: boolean;
  /** The application form while it is open; render it anywhere. */
  form: ReactNode;
} {
  const t = useT(m);
  /**
   * `useSignedIn` and not `useCurrentUser`, whose `null` means signed out, in
   * flight AND errored alike: on a surface where the group document is a real
   * read, a member whose `/me` had not landed was shown "Log ind".
   */
  const signedIn = useSignedIn();
  // Seeded by the group page's layout under `/grupper/[slug]`, a real request
  // anywhere else — hence the `loading` state.
  const { data: group } = useV1Group(groupRef);
  const join = useJoinGroup(groupRef);
  const [asking, setAsking] = useState(false);

  // Closing the form is all this callback owes: the re-reads a join needs are
  // `useJoinGroup`'s own `onSuccess`, which survives an unmount mid-request.
  const sendJoin = (answers?: Record<string, string>) =>
    join.mutate(answers, {
      onSuccess: () => setAsking(false),
      // Kept until verified: the answers are with the server, so the form is done.
      onError: (error) => isJoinHeld(error) && setAsking(false),
    });
  const kept = useIsJoinKept(groupRef);
  const heldFresh = isJoinHeld(join.error);
  const held = heldFresh || kept;

  // OSO-1508: an admin of a group above is not in this one, and may join it
  // straight in, like an invited person.
  const inherited = !!group?.viewerMembership?.isInherited;
  const membership = inherited ? undefined : group?.viewerMembership?.status;
  /**
   * The server runs `answersFor` only when `wantsApproval` holds
   * (`routes/v1/memberships.ts`), so a public group still carrying questions
   * from back when it asked them — the admin page hides the editor without
   * clearing them — admits a plain join and must not be sent through a form.
   */
  // OSO-1353: an invited person joins straight in, with no questions.
  const wantsApproval =
    !!group && !inherited && membership !== "invited" && (group.requiresApproval || group.privacyLevel !== "public_group");
  const hasQuestions = wantsApproval && (group?.applicationQuestions.length ?? 0) > 0;

  /**
   * `join.isSuccess` wins over the group document because the mutation answers
   * with the membership it created, while the invalidated document is still on
   * its way back.
   */
  const state: GroupJoinState = join.isSuccess
    ? join.data?.status === "active"
      ? "joined"
      : "requested"
    : membership === "active"
      ? "member"
      : membership === "pending"
        ? "requested"
        : group?.can.join
          ? "join"
          : signedIn === false
            ? "login"
            : signedIn === true && group
              ? "refused"
              : "loading";

  const joinLabel = join.isPending
    ? wantsApproval ? t.sendingRequest : t.joining
    : wantsApproval ? t.requestMembership : t.join;

  const failure = join.isError && !isJoinHeld(join.error) ? errorText(join.error, t.requestFailed) : null;

  const start = () => {
    if (!hasQuestions) {
      sendJoin();
      return;
    }
    join.reset(); // or a refusal from the last attempt greets an empty form
    setAsking(true);
  };

  const form =
    asking && group ? (
      <ApplicationModal
        questions={group.applicationQuestions}
        onSubmit={sendJoin}
        onClose={() => {
          join.reset();
          setAsking(false);
        }}
        isPending={join.isPending}
        error={failure}
      />
    ) : null;

  return {
    group,
    state,
    joinLabel,
    pending: join.isPending,
    start,
    // With the form open the refusal belongs inside it, or it renders behind
    // the modal's own backdrop.
    failure: asking ? null : failure,
    held,
    heldFresh,
    form,
  };
}
