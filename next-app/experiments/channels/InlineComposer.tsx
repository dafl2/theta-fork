"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RichTextInput, type RichTextInputHandle } from "@/components/RichTextInput";
import { thetaApi } from "@/lib/api/theta";
import { errorText } from "@/lib/errors";
import { useDraft } from "@/lib/hooks/useDraft";
import { groupPostsKey } from "@/lib/hooks/useGroupPage";
import { homeFeedKey } from "@/lib/hooks/useHomeFeed";
import { useT } from "@/lib/i18n/client";
import m from "./messages";

/**
 * A channel's always-open one-line box, as in Slack (OSO-869): type, Enter,
 * and it is a post. Anything more — images, a poll, a title, posting
 * anonymously — goes through the full composer: "+" (or pasting a file) opens
 * it with this text and the files handed over. It is `PostComposer`'s trigger
 * (`renderTrigger`), so the dialog, its draft and its checks stay the one
 * composer there is.
 *
 * Its own draft, under its own key: the full composer's draft is a separate
 * store, and two instances of `useDraft` on one key would overwrite each
 * other. What the full composer holds is shown as the placeholder instead.
 */
export function InlineComposer({
  groupId,
  groupSlug,
  groupName,
  openWith,
  draftLine,
}: {
  groupId: number;
  groupSlug: string;
  groupName: string;
  openWith: (text?: string, files?: File[]) => void;
  draftLine: string | undefined;
}) {
  const t = useT(m);
  const queryClient = useQueryClient();
  const { value, setValue, clear } = useDraft(`channel-inline:${groupSlug}`);
  const inputRef = useRef<RichTextInputHandle>(null);
  const [error, setError] = useState<string | null>(null);

  const post = useMutation({
    mutationFn: (text: string) =>
      thetaApi.createPost(groupSlug, {
        bodyMarkdown: text,
        title: null,
        attachments: [],
        isAnonymous: false,
        dismissedLinkPreviewUrl: null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: groupPostsKey(groupSlug) });
      void queryClient.invalidateQueries({ queryKey: homeFeedKey });
      clear();
      inputRef.current?.clearMentions();
      setError(null);
    },
    onError: (err) => setError(errorText(err, t.inlinePostFailed)),
  });

  // `value` is the DISPLAY text: a mention chip reads "@Bo Bendtsen" there,
  // and only `getRaw()` gives the `@[id]` that tags Bo (and keeps bold).
  const send = () => {
    if (!value.trim() || post.isPending) return;
    post.mutate((inputRef.current?.getRaw() ?? value).trim());
  };

  // The display text, as the full composer's own saved draft holds it: that
  // box can only draw `@[id]` back as a chip from a post's HTML, so raw text
  // would show there as a literal "@[292]". A chip handed over is plain text.
  const handOver = (files?: File[]) => {
    openWith(value, files);
    clear();
    inputRef.current?.clearMentions();
  };

  return (
    <div>
      <div className="flex items-end gap-2 rounded-xl border border-border bg-surface px-2 py-1.5 has-[:focus-visible]:border-border-strong">
        <button
          type="button"
          onClick={() => handOver()}
          aria-label={t.inlineMore}
          title={t.inlineMore}
          className="shrink-0 mb-0.5 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
        {/* RichTextInput's root is a plain block: in this row it shrank to
            its text, leaving the rest of the box dead to a click and the
            @-list (the editor's width) a sliver. The wrapper takes the room. */}
        <div className="min-w-0 flex-1">
          <RichTextInput
            ref={inputRef}
            ariaLabel={t.inlineLabel(groupName)}
            value={value}
            onChange={(v) => {
              setValue(v);
              if (error) setError(null);
            }}
            onSubmit={send}
            submitOnEnter
            onPasteFiles={(files) => handOver(files)}
            placeholder={draftLine ? t.inlineDraft(draftLine) : t.inlinePlaceholder(groupName)}
            disabled={post.isPending}
            multiline
            hideFormattingIcon
            kind="post"
            groupId={groupId}
            groupSlug={groupSlug}
            className="w-full max-h-40 overflow-y-auto bg-transparent px-1 py-1.5 text-sm text-foreground placeholder:text-subtle-foreground focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={send}
          disabled={!value.trim() || post.isPending}
          aria-label={t.inlineSend}
          title={t.inlineSend}
          className="shrink-0 mb-0.5 flex h-8 w-8 items-center justify-center rounded-full text-primary hover:bg-primary-muted disabled:text-subtle-foreground disabled:hover:bg-transparent"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" />
          </svg>
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 px-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
