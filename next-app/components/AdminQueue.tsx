"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { ThetaError } from "@theta/api-client";
import { useV1Members, useMemberActions, flatMembers, type Membership } from "@/lib/hooks/useMembers";
import { Avatar } from "./ui/Avatar";
import { Button } from "./ui/Button";
import { TimeAgo } from "./TimeAgo";
import Link from "next/link";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/lib/i18n/messages/cAdmin";
import { Loader, useLoadGate } from "./ui/Loading";

/**
 * The pending-membership queue.
 *
 * ADDRESSED BY REF, NOT BY ID (D8) — the page above has the slug from the URL
 * and no longer resolves it to a number first.
 *
 * EVERY BUTTON IS `can`. `approve`, `reject` and `ban` come from the same
 * predicates the routes enforce (D11), computed per ROW, so a moderator sees
 * the three actions their write will actually be allowed to make instead of a
 * set derived from their own role. `applicationAnswers` is gated separately
 * and is `null` for anyone below group admin (SG1) — the legacy list served
 * those answers to every viewer who could see the group.
 *
 * REJECT AND EXPEL CARRY A REASON. It is REQUIRED on expel (§2.4) and optional
 * here; a rejection with no stated reason is the support ticket nobody can
 * answer.
 */
/** The members waiting for an answer — the page asks for the same (`RequestsBody`). */
export const PENDING = { status: "pending" } as const;

export function AdminQueue({ groupRef }: { groupRef: string }) {
  const t = useT(m);
  const tc = useT(common);
  const query = useV1Members(groupRef, PENDING);
  const pendingMembers = flatMembers(query.data);
  const actions = useMemberActions(groupRef);
  const arrival = useLoadGate(!query.isLoading);
  const list = useRef<HTMLDivElement>(null);
  const empty = useRef<HTMLDivElement>(null);
  const [said, answered] = useAnswers(list, pendingMembers, () => empty.current);

  // In the card's own room, not stretched to the window's bottom.
  if (!arrival.show) return <Loader fill={false} className="px-4" />;

  return (
    <>
      <p role="status" className="sr-only">
        {said}
      </p>
      {pendingMembers.length === 0 ? (
        <div
          ref={empty}
          tabIndex={-1}
          className={`text-center text-subtle-foreground text-sm py-12 focus:outline-none${arrival.fade ? " animate-arrive" : ""}`}
        >
          {t.noPendingRequests}
        </div>
      ) : (
        <div ref={list} className={`divide-y divide-muted${arrival.fade ? " animate-arrive" : ""}`}>
          <ApproveAll
            userIds={pendingMembers.filter((member) => member.can.approve).map((member) => member.user.id)}
            actions={actions}
            onDone={(firstApproved, message) => answered(firstApproved, 0, message)}
          />
          {pendingMembers.map((member, index) => (
            <RequestRow
              key={member.user.id}
              member={member}
              actions={actions}
              onAnswered={(message) => answered(member.user.id, index, message)}
            />
          ))}

          {query.hasNextPage && (
            <button
              type="button"
              onClick={() => query.fetchNextPage()}
              disabled={query.isFetchingNextPage}
              className="w-full py-3 text-sm text-primary hover:underline disabled:opacity-50"
            >
              {query.isFetchingNextPage ? t.loadingDots : tc.showMore}
            </button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * AN ANSWERED ROW LEAVES, AND FOCUS MUST NOT GO WITH IT. The row goes once the
 * list is read again, and the button that had focus goes with it, which drops
 * a keyboard or screen-reader user on `<body>`. So focus moves to whatever
 * now stands where the row stood in `list` (the row above, when it was the
 * bottom one), else to `fallback`; and the answer is returned to be said in
 * a polite live region (kept mounted, so the last answer is heard too).
 *
 * ONLY WHEN FOCUS WAS LOST. Somebody who tabbed on to another request while
 * the list was read again keeps their place: moving them to the next row
 * would put Enter on a person they never looked at.
 */
function useAnswers(
  list: RefObject<HTMLDivElement | null>,
  rows: Membership[],
  fallback: () => HTMLElement | null | undefined,
) {
  const [said, setSaid] = useState("");
  const pending = useRef<{ userId: number; index: number } | null>(null);
  const ids = rows.map((row) => row.user.id).join(",");

  useEffect(() => {
    const done = pending.current;
    if (!done || ids.split(",").includes(String(done.userId))) return;
    pending.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const left = list.current?.querySelectorAll("[data-request]") ?? [];
    const next = left[Math.min(done.index, left.length - 1)]?.querySelector("button");
    (next ?? fallback())?.focus();
  }, [ids, list, fallback]);

  const answered = (userId: number, index: number, message: string) => {
    pending.current = { userId, index };
    setSaid(message);
  };
  return [said, answered] as const;
}

/**
 * "GODKEND ALLE" OVER THE QUEUE (OSO-1476). One button, and pressing it asks
 * right there, in its own row ("Godkend 13 anmodninger?"), not in a dialog.
 * Only the rows whose `can.approve` holds are counted and sent, and only those
 * on the pages read so far: the count is what the moderator can see. Shown
 * from two up; for one, the row's own Godkend is the same thing.
 *
 * The answer is said like a row's (`onDone`, with the first approved id so
 * focus lands where the rows were); what did not go is said under the bar.
 */
function ApproveAll({
  userIds,
  actions,
  onDone,
}: {
  userIds: number[];
  actions: ReturnType<typeof useMemberActions>;
  onDone: (firstApproved: number, said: string) => void;
}) {
  const t = useT(m);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const busy = actions.approveAll.isPending;
  const count = userIds.length;
  // The button pressed is replaced by the question: focus follows, there and back.
  const yes = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  useEffect(() => {
    if (asking) yes.current?.focus();
    else if (wasAsking.current) open.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  const run = async () => {
    if (busy) return;
    setFailed(null);
    const result = await actions.approveAll.mutateAsync(userIds);
    setAsking(false);
    if (result.failed > 0) setFailed(t.approveAllFailed(result.failed));
    const first = result.approved[0];
    if (first != null) onDone(first, t.approvedAll(result.approved.length));
  };

  if (count < 2 && !failed) return null;
  return (
    <div className="px-4 py-3">
      {count >= 2 &&
        (asking ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="mr-auto text-sm font-medium text-foreground">{t.approveAllAsk(count)}</p>
            <Button
              ref={yes}
              size="sm"
              aria-disabled={busy || undefined}
              className={ROW_BUTTON}
              onClick={() => void run()}
            >
              {t.approveAllYes(count)}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              aria-disabled={busy || undefined}
              className={ROW_BUTTON}
              onClick={() => {
                if (!busy) setAsking(false);
              }}
            >
              {t.approveAllNo}
            </Button>
          </div>
        ) : (
          <div className="flex justify-end">
            <Button
              ref={open}
              size="sm"
              variant="secondary"
              className={ROW_BUTTON}
              onClick={() => setAsking(true)}
            >
              {t.approveAll}
            </Button>
          </div>
        ))}
      {failed && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {failed}
        </p>
      )}
    </div>
  );
}

/** A row's buttons: 44px to a thumb, the queue's old size from `sm` up. */
const ROW_BUTTON = "h-11 sm:h-8 aria-disabled:opacity-50 aria-disabled:cursor-default";

/**
 * One request: who, when, their answers, and the buttons the row's `can`
 * allows. The queue's and the Medlemmer tab's (`PendingRequestsSection`)
 * alike.
 *
 * WHILE AN ANSWER IS IN FLIGHT THE WHOLE ROW IS LOCKED, so nobody approves and
 * bans the same person at once. `aria-disabled` and a guard rather than
 * `disabled`: a disabled button loses focus to `<body>`. After a success the
 * row stays locked until the list drops it; a failure says so under the row
 * and unlocks it.
 */
function RequestRow({
  member,
  actions,
  showBan = true,
  onAnswered,
}: {
  member: Membership;
  actions: ReturnType<typeof useMemberActions>;
  /** Udeluk is permanent, in one click: the admin page's, not the Medlemmer tab's (OSO-1252). */
  showBan?: boolean;
  onAnswered: (said: string) => void;
}) {
  const t = useT(m);
  const name = member.user.name ?? "";
  const userId = member.user.id;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const answer = async (write: () => Promise<unknown>, said: string, failedText: string) => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await write();
      onAnswered(said);
    } catch (err) {
      // A request that is no longer pending is a 404 (another moderator
      // answered it, or the person withdrew it): trying again cannot help.
      const gone = err instanceof ThetaError && (err.status === 404 || err.status === 409);
      setFailed(gone ? t.alreadyAnswered : failedText);
      setBusy(false);
    }
  };

  return (
    <div className="p-4" data-request>
      <div className="flex items-start gap-3">
        <Link href={`/profil/${userId}`}>
          <Avatar url={member.user.avatar.medium} name={member.user.name ?? ""} />
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Link href={`/profil/${userId}`} className="font-semibold text-sm hover:underline">
              {member.user.name}
            </Link>
          </div>
          <p className="text-xs text-subtle-foreground mt-1">
            {t.requested(<TimeAgo date={member.createdAt} />)}
            {/* The event whose open sign-up asked (OSO-785). */}
            {member.viaEvent && (
              <>
                {" "}
                {t.viaEventSignup(
                  <Link href={`/begivenheder/${member.viaEvent.id}`} className="hover:underline">
                    {member.viaEvent.title}
                  </Link>,
                )}
              </>
            )}
          </p>

          {/* Only an ADMIN is shown these, and the server decides that —
              `applicationAnswers` is simply absent for everyone else. */}
          {member.applicationAnswers &&
            Object.keys(member.applicationAnswers).length > 0 && (
              <div className="mt-3 space-y-2 bg-surface-2/50 rounded-lg p-3">
                {Object.entries(member.applicationAnswers).map(([question, answer]) => (
                  <div key={question}>
                    <p className="text-xs font-medium text-muted-foreground">{question}</p>
                    <p className="text-sm text-foreground mt-0.5">{answer}</p>
                  </div>
                ))}
              </div>
            )}

          {/* The app's two: the brand action and a plain one, both at AA
              (the old emerald and red were 3.8:1 under white text). */}
          <div className="flex flex-wrap gap-2 mt-2">
            {member.can.approve && (
              <Button
                size="sm"
                aria-label={t.approveName(name)}
                aria-disabled={busy || undefined}
                className={ROW_BUTTON}
                onClick={() =>
                  answer(() => actions.approve.mutateAsync(userId), t.approvedName(name), t.approveFailed)
                }
              >
                {t.approve}
              </Button>
            )}
            {member.can.reject && (
              <Button
                size="sm"
                variant="secondary"
                aria-label={t.rejectName(name)}
                aria-disabled={busy || undefined}
                className={ROW_BUTTON}
                onClick={() =>
                  answer(() => actions.reject.mutateAsync({ userId }), t.rejectedName(name), t.rejectFailed)
                }
              >
                {t.reject}
              </Button>
            )}
            {showBan && member.can.ban && (
              <Button
                size="sm"
                variant="destructive"
                aria-label={t.banName(name)}
                aria-disabled={busy || undefined}
                className={ROW_BUTTON}
                onClick={() =>
                  answer(
                    () =>
                      actions.ban.mutateAsync({
                        userId,
                        // Stored, and read by every moderator: Danish, like
                        // the backend's stored hide reasons.
                        reason: m.da.banReason,
                      }),
                    t.bannedName(name),
                    t.banFailed,
                  )
                }
              >
                {t.ban}
              </Button>
            )}
          </div>
          {failed && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {failed}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** How many requests the Medlemmer tab shows before it sends you to the queue. */
const SHOWN = 3;

/**
 * THE QUEUE, ON THE MEDLEMMER TAB (OSO-1252). An admin missed two requests in
 * a few days: they waited two clicks deep, under Admin. The first few are
 * here, above the members, with Godkend and Afvis (Udeluk stays on the admin
 * page); the rest are a link away.
 *
 * `count` is `pendingCounts.requests`, null-as-0 for anyone who may not answer
 * requests, so nobody else asks for a queue that would 404 them (D7). Nothing
 * waiting, no section: not even the queue's "Ingen ventende anmodninger". The
 * count is known with the group, so the heading and placeholder rows are
 * drawn at once and the members below do not jump when the rows come.
 *
 * Rendered for every moderator, waiting or not, so the live region outlives
 * the last answer; and the page's member search is where focus goes then.
 */
export function PendingRequestsSection({
  groupRef,
  count,
  searchRef,
}: {
  groupRef: string;
  count: number;
  /** Where focus goes once the last request is answered and the section is gone. */
  searchRef?: RefObject<HTMLInputElement | null>;
}) {
  const t = useT(m);
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // The admin page's own query, so the two share a cache.
  const query = useV1Members(groupRef, PENDING, { enabled: count > 0 });
  const actions = useMemberActions(groupRef);
  const pending = flatMembers(query.data);
  const [said, answered] = useAnswers(list, pending, () => heading.current ?? searchRef?.current);
  const shown = count > 0 && (query.isPending || pending.length > 0);

  return (
    <div>
      <p role="status" className="sr-only">
        {said}
      </p>
      {shown && (
        <section aria-labelledby={headingId} className="mb-4 rounded-card border border-border">
          <h2
            id={headingId}
            ref={heading}
            tabIndex={-1}
            className="px-4 pt-3 text-sm font-semibold text-foreground focus:outline-none"
          >
            {t.requestsHeading(count)}
          </h2>
          <div ref={list} className="divide-y divide-border">
            {query.isPending
              ? Array.from({ length: Math.min(count, SHOWN) }, (_, i) => <RequestPlaceholder key={i} />)
              : pending.slice(0, SHOWN).map((member, index) => (
                  <RequestRow
                    key={member.user.id}
                    member={member}
                    actions={actions}
                    showBan={false}
                    onAnswered={(message) => answered(member.user.id, index, message)}
                  />
                ))}
          </div>
          {(pending.length > SHOWN || query.hasNextPage) && (
            <Link
              href={`/grupper/${groupRef}/admin/anmodninger`}
              className="block border-t border-border px-4 py-3 text-sm text-primary hover:underline"
            >
              {t.seeAllRequests}
            </Link>
          )}
        </section>
      )}
    </div>
  );
}

/** A request's room while the rows are on their way: avatar, two lines, the buttons. */
function RequestPlaceholder() {
  return (
    <div aria-hidden className="p-4 flex items-start gap-3 animate-pulse">
      <div className="w-10 h-10 rounded-full bg-muted shrink-0" />
      <div className="flex-1">
        <div className="h-5 w-32 rounded bg-muted" />
        <div className="h-4 w-20 rounded bg-muted mt-1" />
        <div className="h-11 sm:h-8 w-40 rounded bg-muted mt-2" />
      </div>
    </div>
  );
}
