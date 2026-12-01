/**
 * THE POLL BUILDER'S RULES — the web's PollBuilder (next-app/components/
 * PollBuilder.tsx) without its React: what may be added, what the server is
 * sent. Pure (no React Native), so scripts/check-poll.cjs runs it under node.
 *
 * The closing time is an instant (ms) here, not the web's `datetime-local`
 * string: the app picks it from a day list and hour/minute rows (no
 * date-picker dependency, spec 2026-09-25 §2.8), in the phone's local time.
 */

export type PollResults = "always" | "on_vote" | "on_close" | "staff_only";

export type PollDraft = {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  results: PollResults;
  /** `null` = the poll stays open. */
  closeAt: number | null;
};

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 20;

export const emptyPoll = (): PollDraft => ({ question: "", options: ["", ""], multiple: false, anonymous: false, results: "always", closeAt: null });

/** What stands in the way of adding the poll; its words are in src/i18n/messages/compose.ts. */
export type PollIssue = "closeAtRequired" | "closeAtPast";

/**
 * The web's `advancedIssueFor`, which is the server's `pollDefinitionIssues`
 * for `polls.0.closeAt`: an `on_close` poll with no closing time is a result
 * nobody ever sees, and a poll created already closed cannot be voted in.
 */
export function advancedIssue(results: PollResults, closeAt: number | null, now: number): PollIssue | null {
  if (results === "on_close" && closeAt === null) return "closeAtRequired";
  if (closeAt !== null && closeAt <= now) return "closeAtPast";
  return null;
}

/** The options as the server stores them (trimmed, `z.string().trim()`), empty ones dropped. */
export const filledOptions = (d: PollDraft) => d.options.map((o) => o.trim()).filter(Boolean);

/** The server refuses two options that are the same once trimmed ("Ja" and "Ja "); "ja" and "Ja" are two. */
export function hasDuplicates(d: PollDraft): boolean {
  const filled = filledOptions(d);
  return new Set(filled).size !== filled.length;
}

/** Anything typed that "Kassér afstemning?" would lose. */
export const hasContent = (d: PollDraft) => !!d.question.trim() || d.options.some((o) => o.trim());

export const canAdd = (d: PollDraft, now: number) => !!d.question.trim() && filledOptions(d).length >= MIN_OPTIONS && !hasDuplicates(d) && advancedIssue(d.results, d.closeAt, now) === null;

/** What `polls: [...]` on `POST /groups/{ref}/posts` takes (the web's `pollToInput`). */
export function pollToInput(d: PollDraft) {
  return {
    name: d.question.trim(),
    type: d.multiple ? ("multiple" as const) : ("regular" as const),
    votersVisible: !d.anonymous,
    results: d.results,
    closeAt: d.closeAt === null ? null : new Date(d.closeAt).toISOString(),
    options: filledOptions(d),
  };
}

/** `dayOffset` days from `now`'s date, at `hour`:`minute` local time. */
export function closeAtOf(now: Date, dayOffset: number, hour: number, minute: number): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour, minute).getTime();
}

/** Which of the chooser's days `at` falls on, counted from `now`'s date. */
export function dayOffsetOf(now: Date, at: number): number {
  const d = new Date(at);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
}
