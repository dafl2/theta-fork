"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useT } from "@/lib/i18n/client";
import { linkDestination } from "@/lib/linkDestination";
import m from "@/lib/i18n/messages/unsavedChanges";

/**
 * ASKS BEFORE A FORM WITH UNSAVED CHANGES IS LEFT (OSO-1493). While `dirty`:
 *
 * - a reload or a closed tab gets the browser's own "leave this page?"
 *   (`beforeunload`, the only thing a page may show there);
 * - an in-app link is held in the capture phase, before `Link` and
 *   `NavigationPending` see the click, and the returned dialog asks; leaving
 *   follows the link, staying keeps the page as it was.
 *
 * NOT THE BROWSER'S BACK BUTTON. A page cannot cancel a `popstate`; the way
 * to ask there is to push a copy of the history entry and catch the step off
 * it, and that copy was left behind by every `router.push` the hook did not
 * see (search, the chat dock, a deleted group's redirect), so a later back
 * step reopened the form. Review round 1 dropped it.
 *
 * Render what it returns. The form says what dirty means.
 */
export function useUnsavedChangesGuard(dirty: boolean): ReactNode {
  const t = useT(m);
  const router = useRouter();
  const [asking, setAsking] = useState<string | null>(null);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current) return;
      const to = linkDestination(e);
      if (!to) return;
      // A link inside an editor (the description, a card) is text being edited.
      if (to.link.closest("[contenteditable]")) return;
      // A control inside a row's link (the side menu's "Admin") goes its own way;
      // asking would send "Forlad siden" to the row's address instead.
      const control = (e.target as Element).closest("button");
      if (control && to.link.contains(control)) return;
      e.preventDefault();
      e.stopPropagation();
      setAsking(to.path);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    // Capture, on the window: ahead of `Link`'s own handler.
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("click", onClick, true);
    };
  }, []);

  const leave = () => {
    const to = asking;
    setAsking(null);
    dirtyRef.current = false;
    if (to) router.push(to);
  };

  return (
    <ConfirmDialog
      open={asking !== null}
      title={t.leaveTitle}
      description={t.leaveBody}
      confirmLabel={t.leave}
      cancelLabel={t.stay}
      onConfirm={leave}
      onCancel={() => setAsking(null)}
    />
  );
}
