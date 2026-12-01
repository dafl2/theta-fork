"use client";

import { useState } from "react";
import type { ThetaEvent, UpdateEventInput } from "@/lib/hooks/useEvents";
import { RichTextInput } from "./RichTextInput";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventFaq";

/**
 * Mirrors `MAX_EVENT_FAQ_ITEMS` in backend/src/schemas/events.ts, so "Tilføj
 * spørgsmål" greys out at the number the server refuses past.
 */
const MAX_EVENT_FAQ_ITEMS = 20;

/**
 * One FAQ entry as the event form holds it (OSO-1227). The answer in its two
 * forms, as `PostEditor` keeps a body: `answer` is the display text the input
 * echoes back through `value` (and what dirtiness compares), `answerRaw` the
 * markdown it means (`**`, `@[id]`), which is what is sent. `key` keeps each
 * row's editor attached to its row when the list is reordered. `answerHtml`
 * is the stored answer's rendering, where the editor reads the names behind
 * its `@[id]`s (OSO-702), as the description does.
 */
export interface FaqDraft {
  key: string;
  question: string;
  answer: string;
  answerRaw: string;
  answerHtml?: string | null;
}

const newKey = () => Math.random().toString(36).slice(2);

/** What an event's stored FAQ opens the form as: the raw answer is drawn by the editor. */
export function faqDrafts(faq: ThetaEvent["faq"] | undefined): FaqDraft[] {
  return (faq ?? []).map((f) => ({
    key: newKey(),
    question: f.question,
    answer: f.answer,
    answerRaw: f.answer,
    answerHtml: f.answerHtml,
  }));
}

/** What a save sends: an entry left wholly blank is dropped rather than refused. */
export function faqBody(drafts: FaqDraft[]): NonNullable<UpdateEventInput["faq"]> {
  return drafts
    .map((d) => ({ question: d.question.trim(), answer: d.answerRaw.trim() }))
    .filter((d) => d.question !== "" || d.answer !== "");
}

/** Whether two lists say different things, entry by entry, in order. */
export function faqDiffers(
  a: { question: string; answer: string }[],
  b: { question: string; answer: string }[],
): boolean {
  return a.length !== b.length || a.some((x, i) => x.question !== b[i]!.question || x.answer !== b[i]!.answer);
}

/**
 * The FAQ part of the event form: add, remove and move, as the group rules
 * editor does, but saved with the rest of the form rather than per row. The
 * answer is the description's own editor, in the description's own mode.
 *
 * A group's sidebar cards (OSO-594) are the same list in other words: a title
 * for the question, a text for the answer (`messages`, `max`, `titleMax`).
 *
 * `folded` (the whole event form, OSO-1488): with no entries, only a link
 * under the description; it adds the first entry and focuses its question.
 */
export function EventFaqEditor({
  items,
  onChange,
  groupId,
  onSubmit,
  messages = m,
  max = MAX_EVENT_FAQ_ITEMS,
  titleMax = 300,
  folded = false,
}: {
  messages?: typeof m;
  max?: number;
  titleMax?: number;
  items: FaqDraft[];
  /**
   * An UPDATER, not a value: the answer's editor reports its display text and
   * its markdown one after the other in the same event, and the second call
   * made from this render's `items` would undo the first.
   */
  onChange: (update: (items: FaqDraft[]) => FaqDraft[]) => void;
  groupId?: number;
  onSubmit: () => void;
  folded?: boolean;
}) {
  const t = useT(messages);
  /** The entry the link just added, whose question takes the focus. */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  /** Removing the last entry folds the editor away: the link it leaves takes the focus. */
  const [linkFocus, setLinkFocus] = useState(false);
  const update = (key: string, patch: Partial<FaqDraft>) =>
    onChange((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const move = (from: number, to: number) =>
    onChange((list) => {
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });

  const heading = t.editorHeading ?? t.heading;
  if (folded && items.length === 0) {
    return (
      <button
        type="button"
        onClick={() => {
          const key = newKey();
          setFocusKey(key);
          onChange((list) => [...list, { key, question: "", answer: "", answerRaw: "" }]);
        }}
        autoFocus={linkFocus}
        className="text-xs font-medium text-primary hover:underline"
      >
        + {heading}
      </button>
    );
  }

  return (
    <fieldset>
      <legend className="block text-xs font-medium text-muted-foreground mb-1">{heading}</legend>
      <p className="text-xs text-subtle-foreground mb-2">{t.intro}</p>
      {items.length > 0 && (
        <ol className="space-y-2 mb-2">
          {items.map((d, i) => (
            <li key={d.key} className="rounded-lg border border-border bg-surface p-3 space-y-2">
              <div className="flex items-center gap-1">
                <Input
                  type="text"
                  value={d.question}
                  onChange={(e) => update(d.key, { question: e.target.value })}
                  maxLength={titleMax}
                  placeholder={t.questionPlaceholder}
                  aria-label={t.questionOf(i + 1)}
                  className="min-w-0 flex-1"
                  autoFocus={d.key === focusKey}
                />
                <IconButton label={t.moveUp(i + 1)} disabled={i === 0} onClick={() => move(i, i - 1)}>
                  <polyline points="18 15 12 9 6 15" />
                </IconButton>
                <IconButton label={t.moveDown(i + 1)} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
                  <polyline points="6 9 12 15 18 9" />
                </IconButton>
                <IconButton label={t.remove(i + 1)} onClick={() => {
                    if (folded && items.length === 1) setLinkFocus(true);
                    onChange((list) => list.filter((x) => x.key !== d.key));
                  }}>
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </IconButton>
              </div>
              <RichTextInput
                value={d.answer}
                kind="description"
                // An edit opens with real chips, not `@[id]` tokens (OSO-702).
                mentionSourceHtml={d.answerHtml}
                onChange={(answer) => update(d.key, { answer })}
                onRawChange={(answerRaw) => {
                  // The first draw reports too; an unchanged answer is no change.
                  if (answerRaw !== d.answerRaw) update(d.key, { answerRaw });
                }}
                ariaLabel={t.answerOf(i + 1)}
                placeholder={t.answerPlaceholder}
                multiline
                groupId={groupId}
                hideMentionAll
                onSubmit={onSubmit}
                className="w-full rounded-lg border border-border bg-surface text-foreground px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:border-transparent resize-vertical"
              />
            </li>
          ))}
        </ol>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={items.length >= max}
        onClick={() => onChange((list) => [...list, { key: newKey(), question: "", answer: "", answerRaw: "" }])}
      >
        {t.add}
      </Button>
    </fieldset>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="p-1.5 rounded text-muted-foreground hover:text-foreground hover:bg-surface-2 disabled:opacity-30 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}
