"use client";

import { useEffect, useRef, useState } from "react";
import { Dialog, DialogHeader, DialogTitle, DialogBody } from "./ui/Dialog";
import { cn } from "@/components/ui/cn";
import { cookedToPlainText } from "@/lib/processCooked";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";
import { RichContent } from "./RichContent";

// Roughly where a description starts to dominate the card it sits in — past
// this, clamp it to a few lines and offer "Vis mere".
const DESCRIPTION_TRUNCATE_LENGTH = 220;

/**
 * Running text, its links in the primary ink as a post's are (OSO-594,
 * Niels' feedback): drawn muted with nothing else, "Hjemmeside" in a card
 * under Om read as plain text. Høj kontrast underlines them (globals.css).
 */
const PROSE = "prose text-sm text-muted-foreground leading-relaxed [&_a]:text-primary [&_a:hover]:underline";

/**
 * A GROUP'S OWN WORDS ABOUT ITSELF, folded at four lines with "Vis mere" into
 * a dialog that has the whole text. The group's "Om" card (`GroupInfoSidebar`)
 * and the invitation pages (OSO-1233: the invitee reads it before accepting)
 * draw it.
 *
 * Markdown, drawn from the server's rendering (OSO-1226); its text is only
 * measured, to decide whether it folds.
 *
 * FOLDED, THE PREVIEW'S LINKS ARE NOT TAB STOPS: one past the fourth line
 * was still reachable, and focusing it scrolled the clamped box inside
 * itself. Only the links go (`tabIndex=-1`); the text stays in the
 * accessibility tree, because a screen reader should hear what is on screen
 * (`inert` took the visible lines too). The dialog behind "Vis mere" has the
 * whole text, links and all. `overflow-hidden` is stated, not left to the
 * clamp utility.
 */
export function GroupDescription({
  name,
  html,
  className,
}: {
  /** The dialog's title. */
  name: string;
  html: string;
  className?: string;
}) {
  const t = useT(m);
  const [open, setOpen] = useState(false);
  const long = cookedToPlainText(html).length > DESCRIPTION_TRUNCATE_LENGTH;
  const preview = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A DOM attribute on markup the server rendered: there is no element of
    // ours to put it on. Re-run for new HTML, and undone when it unfolds.
    const links = preview.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? [];
    for (const link of links) {
      if (long) link.tabIndex = -1;
      else link.removeAttribute("tabindex");
    }
  }, [html, long]);

  return (
    <div className={className}>
      <div ref={preview}>
        <RichContent
          part="body"
          html={html}
          className={cn(PROSE, long && "line-clamp-4 overflow-hidden")}
        />
      </div>
      {long && (
        <>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="text-sm font-medium text-primary hover:underline mt-1"
          >
            {t.showMoreText}
          </button>
          <Dialog open={open} onClose={() => setOpen(false)}>
            <DialogHeader onClose={() => setOpen(false)}>
              <DialogTitle>{name}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <RichContent part="body" html={html} className={PROSE} />
            </DialogBody>
          </Dialog>
        </>
      )}
    </div>
  );
}
