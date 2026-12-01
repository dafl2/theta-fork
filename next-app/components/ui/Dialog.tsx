"use client";

import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { useModalSurface } from "@/lib/hooks/useModalSurface";
import { ESCAPE_LAYER } from "@/lib/hooks/useEscapeLayer";
import { drawerIsUp, drawerState, subscribeToDrawer } from "@/lib/drawer";
import { CloseButton } from "./CloseButton";
import { cn } from "./cn";
import { OverlayScrollArea, PANEL_INSET } from "./OverlayScrollArea";

/**
 * What a dialog owes a keyboard — focus in, Tab trapped, Escape, focus
 * restored (OSO-402). That contract now lives in `useModalSurface`
 * (`lib/hooks/useModalSurface.ts`), because two surfaces that are modal but
 * are not centred boxes need it too: the mobile navigation drawer and the
 * emoji bottom sheet (OSO-638). This file is what remains — the centred panel,
 * its backdrop, and the title registry below.
 */

/**
 * Only the top-most surface answers the keyboard. Dialogs stack: the post
 * composer opens a "discard this?" confirmation on top of itself, and without an
 * order one Escape closes both while the trap underneath fights the one on top
 * for the caret.
 *
 * The stack that decides it is no longer private to this file. It used to be an
 * `openDialogs` array here, right for two dialogs and blind to the lightbox and
 * the chat dock, which own document-level Escape listeners of their own.
 * `lib/hooks/useEscapeLayer.ts` is the same idea with those in it — including
 * the rule this file established, that a dialog whose panel contains another
 * layer's panel is underneath it, because React flushes passive effects
 * child-first and mount order alone would name the outer one.
 *
 * The focus trap did not widen with it. Escape asks "is anything drawn over
 * me"; Tab asks "is another *modal* thing over me", and the answers differ
 * because most of what can be drawn over a dialog is not modal and traps
 * nothing. The hover card is the sharp edge: `z-[200]`, so resting the pointer
 * on an author name inside an open dialog makes it topmost, and a trap that
 * stood down for it would let the next Tab walk out into the page behind. So Tab
 * asks the narrower `"rank"` question, the `topmostDialogId()` this file owned.
 * Both questions are asked from `useModalSurface` now.
 */

/**
 * How `DialogTitle` tells the panel what to name itself with.
 *
 * The id is registered rather than assumed: a panel pointing `aria-labelledby`
 * at an id nothing rendered names itself with a dangling reference, worse for a
 * screen reader than no name at all — which is what a seventh caller with
 * neither a `DialogTitle` nor a `label` used to get. It also lets a
 * `DialogTitle` carrying its own `id` be the one the panel points at.
 */
interface DialogTitleRegistry {
  id: string;
  register: (id: string | undefined) => void;
  /** The same for `DialogDescription` and `aria-describedby`. */
  descriptionId: string;
  registerDescription: (id: string | undefined) => void;
}
const DialogTitleIdContext = createContext<DialogTitleRegistry | undefined>(
  undefined,
);

export interface DialogProps {
  open: boolean;
  onClose?: () => void;
  children: ReactNode;
  className?: string;
  /** "center" (default) vertically centers; "top" pins near the top with
   *  some padding, for a dialog opened from deep in a scrolled page. */
  align?: "center" | "top";
  /** The dialog's accessible name when it renders no `DialogTitle` — a
   *  dialog that announces itself as nothing but "dialog" tells a screen
   *  reader user only that they are stuck. */
  label?: string;
}

/**
 * Modal shell with a dimmed backdrop. Controlled via `open`; clicking the
 * backdrop or pressing Escape calls `onClose`. Compose with the Dialog* parts.
 */
export function Dialog({
  open,
  onClose,
  children,
  className,
  align = "center",
  label,
}: DialogProps) {
  /**
   * OVER THE DRAWER, when it opens while the phone's drawer is up (OSO-1532):
   * something a row in the drawer opens — the emoji picker's Perleplade — is
   * drawn above it and answers Escape and Tab first. A dialog that was open
   * before the drawer stays under it. Which drawer is noted as it opens, and
   * it stays over only that one: once it is gone — a row that opens a dialog
   * closes its drawer — the dialog drops back to every dialog's layer, under
   * whatever drawer comes next.
   */
  const [over, setOver] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setOver(open && drawerIsUp() ? (drawerState().shown?.id ?? null) : null);
  }
  const drawer = useSyncExternalStore(subscribeToDrawer, drawerState, drawerState);
  const overDrawer = over != null && drawer.shown?.id === over;
  const panelRef = useModalSurface<HTMLDivElement>({
    open,
    onClose,
    layer: overDrawer ? ESCAPE_LAYER.overDrawer : ESCAPE_LAYER.dialog,
  });
  const titleId = useId();
  const descriptionId = useId();

  // Set by whichever `DialogTitle` actually rendered — `undefined` while none
  // has, which is what keeps `aria-labelledby` off a dialog that has no title
  // to point at. See `DialogTitleIdContext`.
  const [titledBy, setTitledBy] = useState<string | undefined>(undefined);
  const register = useCallback((id: string | undefined) => setTitledBy(id), []);
  const [describedBy, setDescribedBy] = useState<string | undefined>(undefined);
  const registerDescription = useCallback((id: string | undefined) => setDescribedBy(id), []);
  const titleRegistry = useMemo(
    () => ({ id: titleId, register, descriptionId, registerDescription }),
    [titleId, register, descriptionId, registerDescription],
  );

  if (!open) return null;
  return (
    <div
      className={cn(
        "fixed inset-0 flex justify-center p-4",
        overDrawer ? "z-[160]" : "z-50",
        align === "top" ? "items-start pt-24" : "items-center",
        // A short screen (a phone on its side): the panel is the page, top to bottom.
        "short:items-stretch short:p-0",
      )}
    >
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- backdrop; Escape closes the dialog (useModalSurface) */}
      <div
        className="absolute inset-0 bg-black/50 animate-fade-in"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={label ? undefined : titledBy}
        aria-describedby={describedBy}
        // The panel itself is the focus of last resort, for a dialog whose
        // content is pure prose. Not a Tab stop — `focusablesIn` skips -1.
        tabIndex={-1}
        className={cn(
          // BOUNDED, AND THE BODY IS WHAT SCROLLS. The panel had neither a
          // height limit nor an overflow rule, so a dialog taller than the
          // viewport simply overflowed a `fixed inset-0` container and was
          // clipped with nothing to scroll — the bot transcript hit this on
          // any phone, where the reader could see the first few turns and had
          // no way to reach the rest.
          //
          // `100dvh` rather than `100vh` because mobile browsers shrink the
          // visible area as their own chrome appears, and `vh` keeps measuring
          // the larger one — the exact bottom slice that was unreachable.
          // `2rem` is the wrapper's `p-4` on both edges. `flex flex-col` with
          // `min-h-0` on the body (see DialogBody) is what makes the header
          // and footer hold still while the middle scrolls, rather than the
          // whole panel scrolling its own title out of view.
          "relative z-10 flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col bg-surface border border-border rounded-card shadow-xl animate-fade-in outline-none",
          // A top-aligned panel starts 6rem down (`pt-24`): that room comes off its
          // height too, or its footer hangs below a short window (200% zoom), out of reach.
          align === "top" && "max-h-[calc(100dvh-7rem)]",
          // A SHORT SCREEN (a phone on its side, `short:`): a header, a body
          // and a footer that each hold still leave the body a line, or none,
          // and a scroll there reached the page behind. Here the panel is the
          // whole screen's height and scrolls whole — title, fields and buttons
          // — and never hands the scroll on (Thea, 2026-11-25; WCAG 1.3.4).
          // At least 42rem wide there (a minimum, so a caller's wider panel stays wide).
          "short:max-h-dvh short:min-w-[min(42rem,100%)] short:overflow-y-auto short:overscroll-contain short:rounded-none short:border-y-0",
          className,
        )}
      >
        <DialogTitleIdContext.Provider value={titleRegistry}>
          {children}
        </DialogTitleIdContext.Provider>
      </div>
    </div>
  );
}

/**
 * With `onClose`, the header carries the ✕: the title and any line under it
 * share one column, the ✕ sits in its own column beside them. The hover
 * circle reaches 10px past the cross (see `CloseButton`); `gap-5` (20px)
 * leaves 10px of air between it and the text. Long words break and
 * hyphenate inside the column rather than running under the ✕.
 * `className` styles the whole header row.
 */
export function DialogHeader({
  className,
  onClose,
  closeDisabled,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  onClose?: () => void;
  /** Holds the ✕ while the dialog's action runs. */
  closeDisabled?: boolean;
}) {
  if (onClose) {
    return (
      <div className={cn("px-5 py-4 border-b border-border flex justify-between gap-5", className)} {...props}>
        <div className="min-w-0 flex-1 space-y-1 break-words hyphens-auto">{children}</div>
        <CloseButton onClick={onClose} disabled={closeDisabled} />
      </div>
    );
  }
  return (
    <div
      className={cn("px-5 py-4 border-b border-border space-y-1", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function DialogTitle({ className, id, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  const registry = useContext(DialogTitleIdContext);
  const titleId = id ?? registry?.id;
  // A layout effect, so the panel is named before the browser paints it —
  // and unregistered on unmount, because a title rendered conditionally must
  // not leave the panel pointing at an id that is no longer in the document.
  useLayoutEffect(() => {
    if (!registry) return;
    registry.register(titleId);
    return () => registry.register(undefined);
  }, [registry, titleId]);
  return (
    // eslint-disable-next-line jsx-a11y/heading-has-content -- the text arrives as children through {...props}
    <h2
      id={titleId}
      className={cn("font-semibold text-foreground leading-tight", className)}
      {...props}
    />
  );
}

/**
 * Registered like the title, so the panel is described by it as it opens.
 * `as="div"` for a description that holds a list (who a switch removes).
 */
export function DialogDescription({
  className,
  id,
  as: Tag = "p",
  ...props
}: HTMLAttributes<HTMLElement> & { as?: "p" | "div" }) {
  const registry = useContext(DialogTitleIdContext);
  const descriptionId = id ?? registry?.descriptionId;
  useLayoutEffect(() => {
    if (!registry) return;
    registry.registerDescription(descriptionId);
    return () => registry.registerDescription(undefined);
  }, [registry, descriptionId]);
  return (
    <Tag
      id={descriptionId}
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export function DialogBody({
  className,
  scroll = true,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  /**
   * `false` for a short body with something that hangs past its edge — a
   * picker's suggestions. A box that scrolls clips everything drawn outside
   * it, whatever `overflow` its content asks for (OSO-971).
   */
  scroll?: boolean;
}) {
  if (!scroll) return <div className={cn("px-5 py-4", className)} {...props} />;
  // `min-h-0` is load-bearing: a flex child's default `min-height: auto`
  // refuses to shrink below its content, so without it the body pushes the
  // panel past `max-h` and `overflow-y-auto` never has anything to do.
  // The site's scrollbar (OverlayScrollArea): its handle floats over the body
  // rather than taking a strip of its own, and stops short of the panel's
  // rounded corners.
  return (
    // Short screen: no scroll of its own; the whole panel scrolls (above).
    <OverlayScrollArea className="min-h-0 flex-1 short:flex-none" inset={PANEL_INSET}>
      <div className={cn("px-5 py-4", className)} {...props} />
    </OverlayScrollArea>
  );
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "px-5 py-4 border-t border-border flex items-center justify-end gap-3",
        className,
      )}
      {...props}
    />
  );
}
