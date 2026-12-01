"use client";

import { createContext, useContext, useState } from "react";
import { isThetaError } from "@theta/api-client";
import { ConfirmDialog } from "./ui/ConfirmDialog";
import { Badge } from "./ui/Badge";
import { cn } from "./ui/cn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cAnonymousAuthor";
import cPost from "@/lib/i18n/messages/cPost";
import common from "@/lib/i18n/messages/common";
import { useVerificationGate } from "@/lib/hooks/useVerification";
import { allowNamedComments, allowNamedReactions, mayCommentNamed, mayReactNamed } from "@/lib/ownAnonymousPost";

/**
 * THE AUTHOR OF AN ANONYMOUS POST, IN ITS OWN THREAD — OSO-1663.
 *
 * Set by a `PostCard` and read by the card's comment box, a reply's box and
 * every comment's reactions, so the card says it once rather than handing it
 * down through the thread and the lightbox.
 *
 *   own        the viewer wrote this anonymous post (`isOwnAnonymousPost`):
 *              a reaction under it asks before it names them.
 *   byDefault  and the group takes anonymous comments, as far as the card
 *              knows: a comment or reply starts anonymous, and going named
 *              asks first.
 *   refused    the card's own send was refused for being anonymous (a 422):
 *              the group has stopped taking them since.
 *   refuse     what a reply box calls on such a refusal, so every box on the
 *              card stops offering anonymity, not only the one refused.
 *
 * `own && !byDefault` is the author where anonymity is not to be had: the box
 * says their comment shows their name (`NamedCommentLine`) and the first send
 * asks (`useNamedCommentCheck`).
 */
export const OwnAnonymousPost = createContext<{ own: boolean; byDefault: boolean; refused: boolean; refuse: () => void }>({
  own: false,
  byDefault: false,
  refused: false,
  refuse: () => {},
});
export const useOwnAnonymousPost = () => useContext(OwnAnonymousPost);

/** The write was refused because the group has since stopped taking anonymous comments. */
export const anonymousRefused = (error: unknown) => isThetaError(error, "anonymousNotAllowed");

/** "Forfatter til opslaget" — on an anonymous comment by the anonymous post's author, for every reader. */
export function PostAuthorChip({ className }: { className?: string }) {
  const t = useT(m);
  return (
    <>
      {/* Read as its own phrase, not run into "Anonym". */}
      <span className="sr-only">, </span>
      <Badge tone="primary" className={cn("px-1.5 py-0 text-[0.6875rem] leading-4 align-middle", className)}>
        {t.postAuthor}
      </Badge>
    </>
  );
}

/** The face a composer shows while it writes anonymously. */
export function AnonymousFace() {
  return (
    <div className="shrink-0 w-8 h-8 rounded-full bg-muted flex items-center justify-center">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-muted-foreground" aria-hidden="true">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <line x1="23" y1="11" x2="17" y2="11" />
      </svg>
    </div>
  );
}

/**
 * The composer's "Kommenter anonymt" switch. Where comments start anonymous
 * (`byDefault`), turning it off asks first: a named comment there tells
 * everybody who wrote the post. `describedBy` is the id of the line saying why
 * it is on (`WritingAnonymouslyLine`).
 */
export function AnonymousToggle({
  anonymous,
  onChange,
  describedBy,
}: {
  anonymous: boolean;
  onChange: (next: boolean) => void;
  describedBy?: string;
}) {
  const t = useT(cPost);
  const ta = useT(m);
  const tc = useT(common);
  const { byDefault } = useOwnAnonymousPost();
  const [asking, setAsking] = useState(false);
  const why = byDefault && anonymous;
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={anonymous}
        aria-label={t.commentAnonymously}
        aria-describedby={why ? describedBy : undefined}
        onClick={() => (why ? setAsking(true) : onChange(!anonymous))}
        className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
          anonymous ? "bg-foreground text-background" : "text-subtle-foreground hover:bg-muted"
        }`}
        title={anonymous ? t.turnOffAnonymous : t.commentAnonymously}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <line x1="23" y1="11" x2="17" y2="11" />
        </svg>
      </button>
      {asking && (
        <ConfirmDialog
          open
          title={ta.nameTitle}
          description={ta.nameBody}
          confirmLabel={ta.nameConfirm}
          cancelLabel={tc.cancel}
          variant="primary"
          onConfirm={() => {
            setAsking(false);
            onChange(false);
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </>
  );
}

/** Under a composer that writes anonymously because the post is: why it starts that way. */
export function WritingAnonymouslyLine({ anonymous, id }: { anonymous: boolean; id?: string }) {
  const t = useT(m);
  const { byDefault } = useOwnAnonymousPost();
  if (!byDefault || !anonymous) return null;
  return <p id={id} className="mt-1 text-xs text-muted-foreground">{t.writingAnonymously}</p>;
}

/**
 * Under the author's box where anonymity is not to be had: the comment will
 * carry their name. Announced (`role="alert"`) only when it arrives as the
 * answer to a refused send; otherwise it is the send button's description.
 */
export function NamedCommentLine({ refused, id }: { refused: boolean; id?: string }) {
  const t = useT(m);
  return (
    <p id={id} role={refused ? "alert" : undefined} className="mt-1 text-xs text-muted-foreground">
      {t.anonymousRefused}
    </p>
  );
}

/**
 * The author's first named comment under their anonymous post, where the group
 * takes no anonymous ones (any more), asks before it goes: the same question
 * as turning the switch off. Cancelled, nothing is sent and the box keeps
 * everything; answered, it is not asked again under that post this session.
 */
export function useNamedCommentCheck(postId: number, ask: boolean) {
  const t = useT(m);
  const tc = useT(common);
  const [held, setHeld] = useState<(() => void) | null>(null);
  const check = (send: () => void) => {
    if (!ask || mayCommentNamed(postId)) send();
    else setHeld(() => send);
  };
  const dialog = held && (
    <ConfirmDialog
      open
      title={t.nameTitle}
      description={t.nameBody}
      confirmLabel={t.nameConfirm}
      cancelLabel={tc.cancel}
      variant="primary"
      onConfirm={() => {
        allowNamedComments(postId);
        setHeld(null);
        held();
      }}
      onCancel={() => setHeld(null)}
    />
  );
  return { check, dialog };
}

/**
 * A REACTION IS NEVER ANONYMOUS, so on their own anonymous post (or a comment
 * under it) the author is asked once per post before their name goes on one.
 * Taking a reaction off is not asked about, and an account that may not react
 * yet meets the verification sheet first. `dialog` is drawn by the caller,
 * inside whatever surface the reaction was pressed in, and only while asking.
 */
export function useNamedReactionCheck(
  rootPostId: number,
  own: boolean,
  counts: readonly { emoji: string; mine: boolean }[],
  react: (emoji: string, url?: string | null) => void,
) {
  const t = useT(m);
  const tc = useT(common);
  const { intercept } = useVerificationGate();
  const [held, setHeld] = useState<{ emoji: string; url?: string | null } | null>(null);
  const guarded = (emoji: string, url?: string | null) => {
    if (!own || mayReactNamed(rootPostId) || counts.some((c) => c.emoji === emoji && c.mine)) {
      react(emoji, url);
      return;
    }
    if (intercept()) return;
    setHeld({ emoji, url });
  };
  const dialog = held && (
    <ConfirmDialog
      open
      title={t.reactTitle}
      description={t.reactBody}
      confirmLabel={t.reactConfirm}
      cancelLabel={tc.cancel}
      variant="primary"
      onConfirm={() => {
        allowNamedReactions(rootPostId);
        react(held.emoji, held.url);
        setHeld(null);
      }}
      onCancel={() => setHeld(null)}
    />
  );
  return { react: guarded, dialog };
}
