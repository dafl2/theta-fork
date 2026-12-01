"use client";

import { useEffect, useRef } from "react";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/profileLinks";
import {
  MAX_PROFILE_LINKS,
  PROFILE_LINK_LABEL_MAX,
  PROFILE_LINK_URL_MAX,
  emptyLinkDraft,
  linkHref,
  linkProblem,
  profileLinkText,
  type ProfileLink,
  type ProfileLinkDraft,
} from "@/lib/profileLinks";

/** Lucide's `link`, the one icon every link gets on the web (there are no site marks here). */
function LinkIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-subtle-foreground">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

/**
 * A profile's links (OSO-1290), under the bio and the place. Each opens in a
 * new tab, and says nothing for the person's site to Theta's ranking or
 * referrer: `nofollow ugc`, as a link somebody else wrote is. A stored address
 * is read with the save's own http(s) rule and left out if it fails it, as an
 * event's "Link til sted" is.
 */
export function ProfileLinkList({ links }: { links: ProfileLink[] }) {
  const t = useT(m);
  const shown = links.flatMap((l) => {
    const href = linkHref(l);
    return href ? [{ href, text: l.label ?? profileLinkText(href) }] : [];
  });
  if (shown.length === 0) return null;
  return (
    <ul aria-label={t.heading} className="mt-2 space-y-1">
      {shown.map((l, i) => (
        <li key={i} className="min-w-0">
          <a
            href={l.href}
            target="_blank"
            rel="nofollow ugc noopener noreferrer"
            title={l.href}
            className="inline-flex max-w-full items-center gap-1.5 text-sm text-primary hover:underline"
          >
            <LinkIcon />
            <span className="truncate">{l.text}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The links in the profile's edit form: a title and an address per row, add
 * and remove, saved with the rest of the form. `showErrors` turns on once a
 * save was refused for a bad row, so nobody is told off mid-word.
 *
 * FOCUS FOLLOWS THE LIST. A removed row takes its button with it, which drops
 * a keyboard user at the top of the page; so focus moves to the next row's
 * remove button, or to "Tilføj link" when it was the last. A new row takes
 * focus in its address.
 */
export function ProfileLinksEditor({
  items,
  onChange,
  showErrors,
}: {
  items: ProfileLinkDraft[];
  onChange: (items: ProfileLinkDraft[]) => void;
  showErrors: boolean;
}) {
  const t = useT(m);
  const nodes = useRef(new Map<string, HTMLElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  // What to focus once the list the change asked for has rendered.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    (target === "add" ? addButton.current : nodes.current.get(target))?.focus();
  }, [items]);
  const node = (id: string) => (el: HTMLElement | null) => {
    if (el) nodes.current.set(id, el);
    else nodes.current.delete(id);
  };

  const update = (key: string, patch: Partial<ProfileLinkDraft>) =>
    onChange(items.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const remove = (i: number) => {
    const next = items[i + 1];
    focusNext.current = next ? `remove-${next.key}` : "add";
    onChange(items.filter((_, j) => j !== i));
  };
  const add = () => {
    const row = emptyLinkDraft();
    focusNext.current = `url-${row.key}`;
    onChange([...items, row]);
  };

  return (
    <fieldset>
      <legend className="block text-xs font-medium text-muted-foreground mb-1">{t.heading}</legend>
      <p className="text-xs text-subtle-foreground mb-2">{t.intro(MAX_PROFILE_LINKS)}</p>
      {items.length > 0 && (
        // Visible names over the two columns (WCAG 2.4.6): a placeholder goes once
        // typing starts. Each field's own name says which link it is.
        <div aria-hidden className="flex items-center gap-2 mb-1 text-xs font-medium text-muted-foreground">
          <span className="w-28 sm:w-44 shrink-0">{t.labelColumn}</span>
          <span className="min-w-0 flex-1">{t.urlColumn}</span>
        </div>
      )}
      {items.length > 0 && (
        <ol className="space-y-2 mb-2">
          {items.map((d, i) => {
            const problem = showErrors ? linkProblem(d) : null;
            const errorId = `profil-link-fejl-${d.key}`;
            return (
              <li key={d.key}>
                <div className="flex items-center gap-2">
                  <Input
                    value={d.label}
                    onChange={(e) => update(d.key, { label: e.target.value })}
                    maxLength={PROFILE_LINK_LABEL_MAX}
                    placeholder={t.labelPlaceholder}
                    aria-label={t.labelOf(i + 1)}
                    className="w-28 sm:w-44 shrink-0"
                  />
                  <Input
                    ref={node(`url-${d.key}`)}
                    type="url"
                    inputMode="url"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={d.url}
                    onChange={(e) => update(d.key, { url: e.target.value })}
                    maxLength={PROFILE_LINK_URL_MAX}
                    placeholder={t.urlPlaceholder}
                    aria-label={t.urlOf(i + 1)}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={problem ? errorId : undefined}
                    className={problem ? "min-w-0 flex-1 border-destructive" : "min-w-0 flex-1"}
                  />
                  <button
                    ref={node(`remove-${d.key}`)}
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={t.remove(i + 1)}
                    className="shrink-0 size-9 flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </div>
                {problem && (
                  <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
                    {t[problem]}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <Button
        ref={addButton}
        type="button"
        size="sm"
        variant="outline"
        disabled={items.length >= MAX_PROFILE_LINKS}
        onClick={add}
      >
        {t.add}
      </Button>
    </fieldset>
  );
}
