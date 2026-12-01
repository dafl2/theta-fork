"use client";

import { useState, useSyncExternalStore } from "react";
import { FlagRuleSelect } from "./FlagRuleSelect";
import { Button } from "./ui/Button";
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "./ui/Dialog";
import { isThetaError } from "@theta/api-client";
import { errorText } from "@/lib/errors";
import { flagPost } from "@/lib/api/moderation";
import { reportIllegalContent, type IllegalContentCategory } from "@/lib/api/contentReports";
import {
  IllegalCategoryChoice,
  IllegalReportText,
  illegalReportReady,
  ReportRouteChoice,
  type ReportRoute,
} from "./IllegalReportFields";
import illegal from "@/lib/i18n/messages/illegalReport";
import common from "@/lib/i18n/messages/common";
import type { GroupRule } from "@/lib/api/groupRules";
import { useGroupRules } from "@/lib/hooks/useGroupRules";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { usePageOrDialog } from "@/lib/hooks/usePageOrDialog";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cPost";
import report from "@/lib/i18n/messages/cReport";
import flagMessages from "@/lib/i18n/messages/cFlag";
import { NOT_READY_CLASS, READY_IN_CLASS } from "./ui/notReady";
import lib from "@/lib/i18n/messages/lib";

/**
 * ANMELD — a post's or a comment's report (OSO-648), one form in two frames
 * (OSO-1532). It was a box hung off the ⋮ corner for a post and a form under
 * the reply for a comment: two copies of the same three fields. Now it is a
 * dialog from `sm` up and its own page on a phone (`/anmeld`), where a form
 * with typing gets the whole screen.
 *
 * `POST /posts/{id}/flags` derives the group from the post, and takes any
 * post the reader can see — an event's discussion too; `groupId` is only for
 * the rules the reporter may point at, so a comment without one is reported
 * all the same, with no rule to cite.
 *
 * IT STARTS WITH ONE CHOICE (OSO-1594): "Bryder gruppens regler" is that
 * form, to the group's admins; "Ulovligt indhold" goes to Theta instead
 * (`POST /posts/{id}/reports`), with one of six categories, and the group's
 * admins are told nothing. Nothing is chosen for the reader.
 */
export type ReportedContent = { postId: number; groupId?: number | null; kind: "post" | "comment" };

/**
 * WHICH ROUTES THE READER MAY TAKE, as the post or comment itself says
 * (`can.flag`, `can.reportIllegal`): a moderator, a non-member on a public
 * post and somebody who already filed a rule report have Theta's route only.
 */
export type ReportRoutes = { rules: boolean; illegal: boolean };

/**
 * WHAT HAS BEEN REPORTED IN THIS DOCUMENT, PER SIGNED-IN PERSON AND PER
 * ROUTE, so the menu says "Anmeldt ✓" when the reader comes back from the
 * page, as it does after the dialog — and somebody who signs in after them on
 * the same tab is not told they reported it. The two routes are two reports:
 * one filed leaves the other on offer. The server refuses a second report on
 * a route all the same. A small store, so every menu showing the post hears it.
 */
const reportedBy = new Map<number, Set<string>>();
const reportListeners = new Set<() => void>();

function markReported(userId: number, postId: number, route: ReportRoute) {
  const mine = reportedBy.get(userId) ?? new Set<string>();
  mine.add(`${route}:${postId}`);
  reportedBy.set(userId, mine);
  for (const listener of reportListeners) listener();
}

function subscribeToReported(listener: () => void) {
  reportListeners.add(listener);
  return () => reportListeners.delete(listener);
}

/** Whether the signed-in reader has reported this post or comment here, on that route. */
function useReported(postId: number, route: ReportRoute): boolean {
  const userId = useCurrentUser().data?.id;
  return useSyncExternalStore(
    subscribeToReported,
    () => userId != null && reportedBy.get(userId)?.has(`${route}:${postId}`) === true,
    () => false,
  );
}

/** The routes still open to the reader: what the server offers, less what they filed here. */
export function useOpenRoutes(postId: number, can: ReportRoutes): ReportRoutes {
  const rulesDone = useReported(postId, "rules");
  const illegalDone = useReported(postId, "illegal");
  return { rules: can.rules && !rulesDone, illegal: can.illegal && !illegalDone };
}

/** The Anmeld page's address for this post or comment. */
export function contentReportHref({ postId, groupId, kind }: ReportedContent): string {
  return `/anmeld?${kind === "comment" ? "kommentar" : "opslag"}=${postId}${groupId != null ? `&gruppe=${groupId}` : ""}`;
}

const RULE_SELECT =
  "w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The first choice, then that route's fields and the send button. `onDone`
 * once the report is filed. With one route open (`routes`) there is no
 * choice: its fields are the form.
 */
export function ContentReportForm({ routes, ...props }: ReportedContent & { routes: ReportRoutes; onDone: () => void }) {
  const ti = useT(illegal);
  const t = useT(m);
  // Decided as the form opens: the report it files closes its own route, and must not take its receipt away.
  const [offered] = useState(routes);
  const [chosen, setRoute] = useState<ReportRoute | null>(null);
  const route = offered.rules && offered.illegal ? chosen : offered.rules ? "rules" : "illegal";
  // The receipt takes the whole form's place, the choice included.
  const [receipt, setReceipt] = useState(false);
  return (
    <div className="space-y-3">
      {!receipt && offered.rules && offered.illegal && (
        <ReportRouteChoice value={route} onChange={setRoute} rulesHint={ti.routeRulesHint} />
      )}
      {/* Only Theta's route is open: said, since nothing was chosen. */}
      {!receipt && !offered.rules && <p className="text-sm text-muted-foreground">{ti.onlyIllegal}</p>}
      {route === "rules" && <RuleReportFields {...props} />}
      {route === "illegal" && <IllegalReportFields postId={props.postId} onDone={props.onDone} onReceipt={() => setReceipt(true)} />}
      {route === null && (
        // The button's place, waiting for the choice above.
        <div className="flex justify-end">
          <Button disabled>{t.sendReport}</Button>
        </div>
      )}
    </div>
  );
}

/**
 * "Ulovligt indhold": the category, the reporter's words, and the receipt
 * once it went, which says who reads it. A second report is the server's 409,
 * said as such.
 */
function IllegalReportFields({ postId, onDone, onReceipt }: { postId: number; onDone: () => void; onReceipt: () => void }) {
  const t = useT(m);
  const ti = useT(illegal);
  const tc = useT(common);
  const { data: me } = useCurrentUser();
  const [category, setCategory] = useState<IllegalContentCategory | null>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<"form" | "sending" | "sent" | "already" | "failed">("form");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!category) return;
    setState("sending");
    try {
      await reportIllegalContent(postId, { category, text: text.trim() || null });
      setState("sent");
      onReceipt();
      if (me) markReported(me.id, postId, "illegal");
    } catch (e) {
      if (isThetaError(e, "conflict")) {
        setState("already");
        onReceipt();
        if (me) markReported(me.id, postId, "illegal");
      } else {
        // The server's own words where it has them: the daily cap, a refusal.
        setError(errorText(e, ti.failed));
        setState("failed");
      }
    }
  };

  if (state === "sent" || state === "already") {
    return (
      <div className="space-y-3">
        <div role="status">
          {state === "sent" ? (
            <>
              <p className="font-semibold text-foreground">{ti.thanks}</p>
              <p className="mt-1 text-sm text-muted-foreground">{ti.receipt}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{ti.already}</p>
          )}
        </div>
        <div className="flex justify-end">
          <Button onClick={onDone}>{tc.close}</Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <IllegalCategoryChoice value={category} onChange={setCategory} />
      <IllegalReportText category={category} value={text} onChange={setText} />
      {state === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button onClick={() => void submit()} disabled={!illegalReportReady(category, text) || state === "sending"}>
          {state === "sending" ? t.sending : t.sendReport}
        </Button>
      </div>
    </>
  );
}

/** "Bryder gruppens regler": the rule, the reason and the send button, to the group's admins. */
function RuleReportFields({ postId, groupId, kind, onDone }: ReportedContent & { onDone: () => void }) {
  const t = useT(m);
  const tl = useT(lib);
  const rulesQuery = useGroupRules(groupId ?? undefined);
  const rules = rulesQuery.data ?? [];
  /**
   * The rules on their way: the picker's place is drawn, dimmed, and Send
   * waits — a quick send would otherwise go before there was a rule to cite.
   * A disabled query (no group) is not loading; a failed one sends without.
   */
  const rulesLoading = rulesQuery.isLoading;
  // Fades in only where it replaced the dimmed place, not when it was cached.
  const [waited, setWaited] = useState(false);
  if (rulesLoading && !waited) setWaited(true);
  const tFlag = useT(flagMessages);
  const { data: me } = useCurrentUser();
  const [reason, setReason] = useState("");
  const [ruleId, setRuleId] = useState<GroupRule["id"] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      await flagPost(postId, reason || undefined, ruleId);
      if (me) markReported(me.id, postId, "rules");
      onDone();
    } catch (e) {
      setError(errorText(e, tl.reportFailed));
      setPending(false);
    }
  };

  return (
    <>
      {rulesLoading ? (
        <select
          disabled
          aria-label={tFlag.ariaLabel}
          className={`${RULE_SELECT} ${NOT_READY_CLASS}`}
        >
          <option>{tFlag.placeholder}</option>
        </select>
      ) : (
        <FlagRuleSelect rules={rules} value={ruleId} onChange={setRuleId} className={waited ? `${RULE_SELECT} ${READY_IN_CLASS}` : RULE_SELECT} />
      )}
      <div>
        <label htmlFor={`report-${kind}-${postId}`} className="mb-1 block text-sm font-medium text-foreground">
          {t.whatIsTheProblem}
        </label>
        <textarea
          id={`report-${kind}-${postId}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={4}
          placeholder={t.optionalReason}
          className="w-full resize-none rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-foreground placeholder:text-subtle-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button onClick={() => void submit()} disabled={pending || rulesLoading}>
          {pending ? t.sending : t.sendReport}
        </Button>
      </div>
    </>
  );
}

export function contentReportTitle(t: (typeof report)["da"], kind: ReportedContent["kind"]): string {
  return kind === "comment" ? t.reportComment : t.reportPost;
}

/**
 * "Anmeld" from a post's or a comment's menu: `start` opens the dialog, or on
 * a phone the page; `dialog` is where the caller draws it. `offered`: the
 * reader may report it by some route (`can`, off the post or comment), so the
 * menu has the item; `done`: every route they had is used ("Anmeldt ✓").
 */
export function useContentReport({ can, ...content }: ReportedContent & { can: ReportRoutes }) {
  const t = useT(report);
  const { open, start, close } = usePageOrDialog(() => contentReportHref(content));
  const routes = useOpenRoutes(content.postId, can);
  // Something to report by some route; and every route there was is used.
  const offered = can.rules || can.illegal;
  const done = offered && !routes.rules && !routes.illegal;
  const dialog =
    open ? (
      <Dialog open onClose={close} align="top">
        <DialogHeader onClose={close}>
          <DialogTitle>{contentReportTitle(t, content.kind)}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <ContentReportForm {...content} routes={routes} onDone={close} />
        </DialogBody>
      </Dialog>
    ) : null;
  return { start: () => start(), dialog, offered, done };
}
