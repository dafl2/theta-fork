"use client";

import { systemConfirmsCopy } from "@/lib/clipboard";
import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import { useNotice } from "@/components/Notice";
import { useLongPress } from "@/lib/hooks/useLongPress";
import { nativeMenusSupported } from "@/lib/nativeMenu";
import { tapSplitter } from "@/lib/doubleTap";

/**
 * What a tap inside a post or a comment leaves to the thing it landed on: a
 * link, a button (a pill, Reagér, a picture), a field, a player.
 */
const OWN_TAP =
  'a, button, input, textarea, select, label, summary, video, audio, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [contenteditable="true"], [data-own-tap]';

/**
 * A POST OR A COMMENT UNDER A FINGER (Thea, 2026-11-24), as in the app:
 *
 *  - a tap opens it on its own page (`href`: a post's page, a comment's place
 *    on it), once the double-tap window has passed. A DOUBLE TAP DOES NOTHING
 *    (Thea, 2026-11-24): its second tap calls the first one off. No `href`
 *    (already on that page): a tap does nothing.
 *  - a hold copies its text (`text`) and says so.
 *
 * Touch only: a mouse's click and selection are as they were. A tap on a
 * link, a button or a field inside is that thing's own, and so is a tap that
 * ends a text selection.
 */
export function useTouchOpen({
  href,
  text,
  copiedLabel,
  onOpen,
}: {
  href: string | null;
  /** The plain text a hold copies; empty, and a hold does nothing. */
  text: () => string;
  /** The notice once copied ("Kopieret"). */
  copiedLabel: string;
  /** Just before the page opens (the card's hand-over of what is unread). */
  onOpen?: () => void;
}) {
  const router = useRouter();
  const [notice, setNotice] = useNotice();
  const finger = useRef(false);
  const opening = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const splitter = useRef(tapSplitter());
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    splitter.current.cancel();
  }, []);
  // The app's own long-press menu (Kopiér tekst among it) answers a hold there.
  // THE COPY HAPPENS AS THE FINGER LIFTS, not when the hold is recognised:
  // Safari lets a page write the clipboard only inside the user's gesture,
  // which a timer firing while the finger is still down is not — on an
  // iPhone nothing was copied. The hold marks the words; the lift copies them.
  const held = useRef<string | null>(null);
  const hold = useLongPress(!nativeMenusSupported(), () => {
    held.current = text() || null;
  });
  const copyHeld = () => {
    const words = held.current;
    held.current = null;
    if (!words) return;
    void navigator.clipboard?.writeText(words).then(
      // Not where the phone says "Copied" itself (`systemConfirmsCopy`).
      async () => {
        if (!(await systemConfirmsCopy())) setNotice(copiedLabel);
      },
      () => {},
    );
  };

  const bind = {
    ...hold,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      finger.current = e.pointerType === "touch";
      held.current = null;
      hold.onPointerDown(e);
    },
    onPointerUp: () => {
      hold.onPointerUp();
      copyHeld();
    },
    onPointerCancel: () => {
      held.current = null;
      hold.onPointerCancel();
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (!finger.current || !href || e.defaultPrevented) return;
      if ((e.target as Element).closest?.(OWN_TAP)) return;
      if (window.getSelection()?.toString()) return;
      if (opening.current) return;
      splitter.current.tap(() => {
        opening.current = true;
        // Back on this page later (the browser's back keeps it): a tap opens it again.
        timer.current = setTimeout(() => (opening.current = false), 1500);
        onOpen?.();
        router.push(href);
      });
    },
  };
  return { bind, notice };
}
