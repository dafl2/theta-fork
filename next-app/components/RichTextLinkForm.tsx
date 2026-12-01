"use client";

import { useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { SAFE_HREF_RE } from "@/lib/richText/editorDom";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cComposer";
import mc from "@/lib/i18n/messages/common";

/**
 * What a member typed as a link's address, as one the editor will keep:
 * "ogtal.dk" gains its `https://`, an e-mail address its `mailto:`, and any
 * other scheme (`javascript:`) is refused rather than written into the post.
 */
export function normalizeHref(input: string): string | null {
  const url = input.trim();
  if (!url || /\s/.test(url)) return null;
  const href = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : /^[^/@]+@[^/@]+\.[^/@]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
  if (!SAFE_HREF_RE.test(href)) return null;
  try {
    return new URL(href).hostname || href.startsWith("mailto:") ? href : null;
  } catch {
    return null;
  }
}

/**
 * RichTextInput's link row (OSO-1226): the text to show and the address,
 * opened from the toolbar's link button under the formatting row.
 *
 * A row, not a dialog: the editor is often inside one already (the post
 * composer), and the row keeps the text it links in view. It is not a
 * <form> for the same reason: the event and comment composers are forms,
 * and a form may not hold another. Enter inserts and Escape cancels, from
 * either field; the Escape is marked handled so the dialog around it stays.
 */
export function RichTextLinkForm({
  initialText,
  onInsert,
  onCancel,
}: {
  initialText: string;
  onInsert: (text: string, href: string) => void;
  onCancel: () => void;
}) {
  const t = useT(m);
  const tc = useT(mc);
  const [text, setText] = useState(initialText);
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState(false);

  const submit = () => {
    const href = normalizeHref(url);
    if (!href) return setInvalid(true);
    onInsert(text.trim() || url.trim(), href);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div role="group" aria-label={t.insertLink} className="flex flex-wrap items-end gap-2 mb-1 p-2 rounded-lg border border-border bg-surface">
      <label className="flex-1 min-w-32 text-xs text-muted-foreground">
        {t.linkText}
        <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} autoFocus={!initialText} />
      </label>
      <label className="flex-1 min-w-32 text-xs text-muted-foreground">
        {t.linkUrl}
        <Input
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={onKeyDown}
          autoFocus={!!initialText}
          aria-invalid={invalid}
        />
      </label>
      <Button type="button" size="sm" onClick={submit}>
        {t.insertLink}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        {tc.cancel}
      </Button>
      {invalid && (
        <p role="alert" className="w-full text-xs text-destructive">
          {t.linkInvalid}
        </p>
      )}
    </div>
  );
}
