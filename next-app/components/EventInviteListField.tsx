"use client";

import { useDeferredValue, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Badge } from "@/components/ui/Badge";
import { Switch } from "@/components/ui/Switch";
import { errorText } from "@/lib/errors";
import { formatCount } from "@/lib/counts";
import { diffInvitees, MAX_INVITEES, parseInviteEmails, type ParsedInviteEmails } from "@/lib/inviteEmails";
import {
  useEventInvitees,
  useSaveEventInvitees,
  type InviteeList,
  type InviteeStatus,
  type SavedInviteeList,
} from "@/lib/hooks/useEventInvitees";
import type { ThetaEvent } from "@/lib/hooks/useEvents";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventAttendanceAdmin";

/**
 * INVITE-ONLY EVENTS IN THE COMPOSER (invite-only events spec): the
 * "Avanceret" disclosure, its "Kun efter invitation" switch, and the list of
 * invited e-mails — typed or pasted, previewed as it will be saved, and on an
 * event that is already invite-only diffed against the saved list and saved
 * on its own button (the list REPLACES the saved one, so the editor sees the
 * +/− before it does).
 */

/**
 * "Avanceret": a button that says whether it is open, and nothing in the tab
 * order while closed. `heading`: the button inside an `<h2>`, with a line on
 * what is in it, as a band of the whole event form (OSO-1488), which draws
 * the hairline above it.
 */
export function AdvancedSection({
  open,
  onToggle,
  heading = false,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  heading?: boolean;
  children: React.ReactNode;
}) {
  const t = useT(m);
  const panelId = useId();
  const titleId = useId();
  const introId = useId();
  const toggle = (
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        // Named "Avanceret" alone; the line under it describes.
        aria-labelledby={heading ? titleId : undefined}
        aria-describedby={heading ? introId : undefined}
        onClick={onToggle}
        className={`flex w-full items-center justify-between gap-3 rounded-control text-left text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 ${
          heading ? "min-h-11 text-base font-semibold" : "text-sm font-medium"
        }`}
      >
        {heading ? (
          <span>
            <span id={titleId} className="block">
              {t.advanced}
            </span>
            <span id={introId} className="mt-0.5 block text-xs font-normal text-subtle-foreground">
              {t.advancedIntro}
            </span>
          </span>
        ) : (
          t.advanced
        )}
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
  );
  return (
    <div className={heading ? undefined : "border-t border-border pt-3"}>
      {heading ? <h2>{toggle}</h2> : toggle}
      {/* Not rendered while closed: hidden means out of reach. */}
      {open && (
        <div id={panelId} className={heading ? "mt-5 space-y-5" : "mt-3 space-y-3"}>
          {children}
        </div>
      )}
    </div>
  );
}

export function InviteOnlySwitch({
  checked,
  onChange,
  titleClassName = "text-xs font-medium text-muted-foreground",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The whole event form's rows name themselves larger (OSO-1488). */
  titleClassName?: string;
}) {
  const t = useT(m);
  const helpId = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <p className={titleClassName}>{t.inviteOnly}</p>
        <p id={helpId} className="text-xs text-subtle-foreground">
          {t.inviteOnlyHelp}
        </p>
      </div>
      <Switch aria-label={t.inviteOnly} aria-describedby={helpId} checked={checked} onChange={onChange} />
    </div>
  );
}

/** The server's cap on the organisers' question (`REQUEST_QUESTION_MAX`). */
export const REQUEST_QUESTION_MAX = 300;

/**
 * THE ORGANISERS' QUESTION (OSO-1340): one optional line asked of whoever
 * requests to attend, shown to them above the note. Only while invite-only is
 * on, since nobody else asks.
 */
export function RequestQuestionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT(m);
  const id = useId();
  const helpId = useId();
  const counterId = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-muted-foreground">
        {t.requestQuestionLabel}
      </label>
      <Input
        id={id}
        value={value}
        maxLength={REQUEST_QUESTION_MAX}
        aria-describedby={`${helpId} ${counterId}`}
        onChange={(e) => onChange(e.target.value)}
      />
      {/* The decline message's help and "12/500 tegn", as in the same dialog family. */}
      <div className="flex justify-between gap-2 text-xs text-subtle-foreground">
        <p id={helpId}>{t.requestQuestionHelp}</p>
        <p id={counterId} className="shrink-0 tabular-nums">
          {t.charCount(value.length, REQUEST_QUESTION_MAX)}
        </p>
      </div>
    </div>
  );
}

/** Whether a parsed list can be sent: nothing unreadable in it, and not over the cap. */
export function inviteListProblem(parsed: ParsedInviteEmails): "invalid" | "tooMany" | null {
  if (parsed.invalid.length > 0) return "invalid";
  if (parsed.valid.length > MAX_INVITEES) return "tooMany";
  return null;
}

/** How many problem lines are named under the box; the count says the rest. */
const PROBLEMS_SHOWN = 50;
/** One line of the box in px: `leading-5`, shared by the gutter so the numbers line up. */
const LINE_PX = 20;

/**
 * THE BOX AND ITS PREVIEW — controlled, so the composer can hold a new event's
 * list in its form and send it after `POST /events`.
 *
 * NUMBERED LINES. A pasted list runs to hundreds of lines, and "ugyldig:
 * ledsager" is no help finding the row it came from. Lines do not wrap
 * (`wrap="off"`), so a number always names one line, and every problem under
 * the box names its line and jumps there.
 */
export function InviteListInput({
  value,
  onChange,
  parsed,
}: {
  value: string;
  onChange: (value: string) => void;
  parsed: ParsedInviteEmails;
}) {
  const t = useT(m);
  const locale = useLocale();
  const boxId = useId();
  const helpId = useId();
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const problem = inviteListProblem(parsed);
  const lineCount = Math.max(5, value.split("\n").length);
  const invalidCount = parsed.invalid.reduce((n, l) => n + l.entries.length, 0);

  const goToLine = (line: number) => {
    const box = boxRef.current;
    if (!box) return;
    const lines = value.split("\n");
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    box.focus();
    box.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    box.scrollTop = Math.max(0, (line - 2) * LINE_PX);
  };
  const lineButton = (line: number) => (
    <button
      type="button"
      onClick={() => goToLine(line)}
      aria-label={t.goToLine(line)}
      className="font-medium underline underline-offset-2 hover:no-underline"
    >
      {t.lineN(line)}
    </button>
  );

  return (
    <div className="space-y-1">
      <label htmlFor={boxId} className="block text-xs font-medium text-muted-foreground">
        {t.inviteListLabel}
      </label>
      <p id={helpId} className="text-xs text-subtle-foreground">
        {t.inviteListHelp}
      </p>
      {/* At most `max-h-60` (2026-10-30): the gutter holds a number for every
          line, and stretched the row — and the box with it — to the whole list.
          Capped, the gutter is clipped and the box scrolls, taking it along. */}
      <div className="flex max-h-60 overflow-hidden rounded-control border border-border bg-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:border-transparent">
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="shrink-0 select-none overflow-hidden border-r border-border py-2 pl-2 pr-1.5 text-right font-mono text-xs leading-5 text-subtle-foreground"
        >
          {Array.from({ length: lineCount }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
          {/* Room for the box's horizontal scrollbar, so the last number can scroll level with its line. */}
          <div className="h-4" />
        </div>
        <Textarea
          ref={boxRef}
          id={boxId}
          aria-describedby={helpId}
          rows={7}
          wrap="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={(e) => {
            if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
          }}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="min-w-0 flex-1 overflow-auto resize-none whitespace-pre rounded-none border-0 bg-transparent font-mono text-xs leading-5 focus-visible:ring-0"
        />
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {t.preview(parsed.valid.length, invalidCount, parsed.duplicates.length)}
      </p>
      {parsed.invalid.length > 0 && (
        <div className="text-xs text-destructive">
          <p>{t.invalidEntries}</p>
          <ul className="break-words">
            {parsed.invalid.slice(0, PROBLEMS_SHOWN).map((l) => (
              <li key={l.line}>
                {lineButton(l.line)}: {l.entries.join(" ")}
              </li>
            ))}
          </ul>
          {parsed.invalid.length > PROBLEMS_SHOWN && <p>…</p>}
        </div>
      )}
      {parsed.duplicates.length > 0 && (
        <div className="text-xs text-muted-foreground">
          <p>{t.duplicatesHeading}</p>
          <ul className="break-words">
            {parsed.duplicates.slice(0, PROBLEMS_SHOWN).map((d) => (
              <li key={d.line + d.email}>
                {lineButton(d.line)}: {d.email} ({t.alsoOnLine(d.firstLine)})
              </li>
            ))}
          </ul>
          {parsed.duplicates.length > PROBLEMS_SHOWN && <p>…</p>}
        </div>
      )}
      {problem === "tooMany" && (
        <p className="text-xs text-destructive">{t.tooMany(formatCount(MAX_INVITEES, locale))}</p>
      )}
    </div>
  );
}

/** The text a saved list is shown as in the box: one address a line. */
function listText(list: InviteeList): string {
  return list.invitees.map((i) => i.email).join("\n");
}

/**
 * AN INVITE-ONLY EVENT'S LIST, SAVED AT ONCE — on the event page's "info"
 * card, for an event the server already calls invite-only (so the list's
 * endpoints answer). Not saved with Gem: like the editors field beside it, it
 * is its own write.
 */
export function EventInviteListManager({ event }: { event: ThetaEvent }) {
  const t = useT(m);
  const listQuery = useEventInvitees(event.id);
  const save = useSaveEventInvitees();
  const [text, setText] = useState<string | null>(null);
  const [result, setResult] = useState<SavedInviteeList | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Seeded once, from the first list that arrives: a refetch must not take
  // away what is being typed.
  const list = listQuery.data;
  if (list && text === null) setText(listText(list));

  const deferredText = useDeferredValue(text ?? "");
  const parsed = useMemo(() => parseInviteEmails(deferredText), [deferredText]);
  const current = useMemo(() => list?.invitees.map((i) => i.email) ?? [], [list]);
  const diff = useMemo(() => diffInvitees(current, parsed.valid), [current, parsed.valid]);
  const problem = inviteListProblem(parsed);
  const changed = diff.added.length > 0 || diff.removed.length > 0;

  if (listQuery.isPending) return <p className="text-xs text-muted-foreground">{t.loadingList}</p>;
  if (!list) return <p role="alert" className="text-xs text-destructive">{t.listUnreadable}</p>;

  function submit() {
    setError(null);
    setResult(null);
    // The box as it is NOW, not the deferred parse the preview shows: the save
    // replaces the list, so a parse a keystroke behind would drop that edit.
    const latest = parseInviteEmails(text ?? "");
    const latestProblem = inviteListProblem(latest);
    if (latestProblem) {
      setError(latestProblem === "invalid" ? t.fixInvalid : null);
      return;
    }
    save.mutate(
      { eventId: event.id, emails: latest.valid },
      {
        onSuccess: (saved) => {
          setResult(saved);
          setText(listText(saved));
        },
        onError: (err) => setError(errorText(err, t.listFailed)),
      },
    );
  }

  return (
    <div className="space-y-3">
      <InviteListInput value={text ?? ""} onChange={setText} parsed={parsed} />
      <div className="space-y-1">
        {changed ? (
          <>
            <p className="text-xs text-foreground">
              <span className="sr-only">{t.diffLabel}: </span>
              <span className="font-medium">{t.diff(diff.added.length, diff.removed.length)}</span>
            </p>
            <EmailDisclosure summary={t.addedList(diff.added.length)} emails={diff.added} />
            <EmailDisclosure summary={t.removedList(diff.removed.length)} emails={diff.removed} />
          </>
        ) : (
          <p className="text-xs text-subtle-foreground">{t.noChanges}</p>
        )}
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" size="sm" onClick={submit} disabled={!changed || problem !== null || save.isPending}>
          {save.isPending ? t.savingList : t.saveList}
        </Button>
      </div>
      {result && (
        <p role="status" className="text-xs text-success-muted-foreground">
          {t.savedList(result.added, result.removed, result.autoApproved)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <InviteeStatusList list={list} />
    </div>
  );
}

function EmailDisclosure({ summary, emails }: { summary: string; emails: string[] }) {
  if (emails.length === 0) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">{summary}</summary>
      <ul className="mt-1 max-h-40 overflow-y-auto font-mono text-foreground">
        {emails.map((email) => (
          <li key={email}>{email}</li>
        ))}
      </ul>
    </details>
  );
}

/** Rows drawn at first, and added per "Vis flere": a few thousand at once is a slow page. */
const PAGE = 100;

const STATUS_TONE: Record<InviteeStatus, "success" | "destructive" | "neutral"> = {
  attending: "success",
  declined: "destructive",
  not_responded: "neutral",
};

/** WHO ON THE LIST HAS ANSWERED, with the counts — filtered, and drawn a page at a time. */
export function InviteeStatusList({ list }: { list: InviteeList }) {
  const t = useT(m);
  const locale = useLocale();
  const filterId = useId();
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE);
  const needle = useDeferredValue(filter.trim().toLowerCase());
  const matches = useMemo(
    () => (needle ? list.invitees.filter((i) => i.email.includes(needle)) : list.invitees),
    [list.invitees, needle],
  );
  const statusLabel: Record<InviteeStatus, string> = {
    attending: t.statusAttending,
    declined: t.statusDeclined,
    not_responded: t.statusNotResponded,
  };
  const n = (count: number) => formatCount(count, locale);

  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-xs font-medium text-muted-foreground">{t.statusHeading}</h3>
      <p className="text-sm text-foreground">{t.attendingOf(n(list.counts.attending), n(list.counts.total))}</p>
      <p className="text-xs text-muted-foreground">
        {t.restCounts(n(list.counts.declined), n(list.counts.notResponded))}
      </p>
      {list.invitees.length === 0 ? (
        <p className="text-xs text-subtle-foreground">{t.noInvitees}</p>
      ) : (
        <>
          <label htmlFor={filterId} className="sr-only">
            {t.filterInvitees}
          </label>
          <Input
            id={filterId}
            type="search"
            value={filter}
            placeholder={t.filterInvitees}
            onChange={(e) => {
              setFilter(e.target.value);
              setShown(PAGE);
            }}
          />
          {matches.length === 0 ? (
            <p className="text-xs text-subtle-foreground">{t.noMatches}</p>
          ) : (
            // A scroll region with nothing focusable inside: focusable itself,
            // or a keyboard cannot scroll it (Safari makes none so).
            <div
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll region must take focus to be scrolled by keyboard (WCAG 2.1.1)
              tabIndex={0}
              role="region"
              aria-label={t.statusHeading}
              className="max-h-60 overflow-y-auto rounded-control pr-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ul className="divide-y divide-border">
                {matches.slice(0, shown).map((invitee) => (
                  <li key={invitee.email} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate font-mono text-xs text-foreground">{invitee.email}</span>
                    <Badge tone={STATUS_TONE[invitee.status]}>{statusLabel[invitee.status]}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {matches.length > shown && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setShown((s) => s + PAGE * 5)}>
              {t.showMoreInvitees(n(Math.min(PAGE * 5, matches.length - shown)))}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
