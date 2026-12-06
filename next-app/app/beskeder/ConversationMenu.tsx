"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Conversation, GroupSummary, UserSummary } from "@/lib/api/messages";
import { isThetaError } from "@theta/api-client";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Switch } from "@/components/ui/Switch";
import {
  useAddParticipants,
  useLeaveConversation,
  useMuteConversation,
  useSetPostCardPush,
  useRenameConversation,
} from "@/lib/hooks/useConversation";
import {
  useBlockUser,
  useIsBlocked,
  useUnblockUser,
} from "@/lib/hooks/useMessageRequests";
import { useDismissable } from "@/lib/hooks/useDismissable";
import { useAnchoredPosition } from "@/lib/hooks/useAnchoredPosition";
import { conversationTitle, newConversationWith, otherParticipants, personNameIn } from "./participants";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dmsMenu";
import mc from "@/lib/i18n/messages/common";
import invite from "@/lib/i18n/messages/dmInvite";
import { ConversationInviteDialog } from "./ConversationInviteDialog";
import { MAX_PARTICIPANTS, ParticipantPicker } from "./ParticipantPicker";
import { useReportPerson } from "./ReportDialog";
import { useGroupRecipients } from "@/lib/hooks/useRecipientSearch";
import { useUsersMessaging } from "@/lib/hooks/useUserMessaging";
import { BUTTON_EDGE } from "@/components/ui/forcedColors";
import { MUTE_CHOICES, useUnmuteLabel, type MuteChoice } from "@/lib/conversationMute";
import { DropdownHeader } from "@/components/ui/DropdownHeader";

/** Which "are you sure?" prompt is currently open, if any. */
type PendingConfirm = "leave" | "block" | null;

/** The server's own bound on `Conversation.name`; the field stops there too. */
const MAX_NAME_LENGTH = 80;

/**
 * How tall to assume the dropdown is when choosing which side of the ⋮ it
 * opens on. A guess is all that is available — the side is decided as the menu
 * opens, before it has rendered — and it is deliberately the FULL menu:
 * about, mark unread, mute, name, add, block, report, leave is eight
 * rows of 42px plus the list's padding. Erring high only means a menu that would just
 * about have fitted below opens upward instead.
 */
const MENU_HEIGHT_ESTIMATE = 400;

/**
 * The report picker's own cap, in px — what `max-h-72` used to say. A design
 * choice rather than a placement one: a group with forty participants must not
 * open a menu the height of the screen. It is now taken together with the room
 * actually available, since a cap taller than the viewport caps nothing.
 */
const REPORT_PICKER_MAX_HEIGHT = 288;

/**
 * The ⋮ menu for a conversation: mark unread, mute, name it, add participants,
 * block, report, leave.
 *
 * Its own component because the conversation now has two frames — the page
 * header and a docked chat window — and "you can report spam from the page but
 * not from the tray" is exactly the kind of gap that appears when a menu is
 * built into one of them.
 */
export function ConversationMenu({
  conversation,
  compact = false,
  onGone,
  onShowInfo,
}: {
  conversation: Conversation;
  /** Smaller trigger for the chat dock's 48px header. */
  compact?: boolean;
  /**
   * Called after leaving, blocking, deleting or marking unread succeeds — i.e.
   * once this conversation is no longer something the current user should keep
   * looking at. The docked chat window closes itself on this; the full page
   * navigates back to the inbox. Without it, blocking or deleting the very
   * conversation you have open leaves it sitting on screen as if nothing
   * happened — and marking one unread would leave the member staring at the
   * thread they just said they had not got to.
   */
  onGone?: () => void;
  /**
   * Opens "Om samtalen" — who is in it, with links to their profiles, and the
   * groups you share. The docked window has no room for the page's details
   * pane, so the menu is its way in, as the "…" is in the app.
   */
  onShowInfo?: () => void;
}) {
  const t = useT(m);
  const tc = useT(mc);
  const locale = useLocale();
  const personName = personNameIn(locale);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const ti = useT(invite);
  // `null` = the naming dialog is closed. A string — including "" — is the
  // draft, so opening it on an unnamed conversation is not the same state as
  // it being shut.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  // In a group conversation "report" has to ask who; in a 1:1 there is only
  // one possible answer, so it is skipped.
  const [pickingReportTarget, setPickingReportTarget] = useState(false);
  // "Slå lyd fra" shows its four durations in the menu's place (OSO-1640),
  // as the report picker does: this menu is hand-placed (`useAnchoredPosition`),
  // not an `ActionMenu`, so the inbox row's step cannot be used here.
  const [pickingMute, setPickingMute] = useState(false);
  // "Tilbage" from the durations: focus back on "Slå lyd fra", which it left.
  const refocusMute = useRef(false);
  // Blocking is opt-in from an established conversation; the accept gate's
  // own report defaults it on, because there declining and blocking are
  // usually the same intent. The report's own "block and hide" checkbox ends
  // the relationship exactly like the standalone Bloker action does — same
  // onGone.
  const report = useReportPerson({
    conversationId: conversation.id,
    defaultBlock: false,
    onReported: (result) => {
      if (result.blocked) onGone?.();
    },
  });
  const [picked, setPicked] = useState<UserSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  /**
   * "Tilføj" pressed: the add dialog asks first (OSO-1563), naming who will
   * see every earlier message, and offers a new group chat instead — the
   * history is the reason somebody might not want to add them here.
   */
  const [confirmingAdd, setConfirmingAdd] = useState(false);
  const router = useRouter();
  /**
   * Whom of the people picked the add reaches as a request (OSO-1576): asked
   * once "Tilføj" is pressed, one lookup each — the 1:1's own query. Any
   * participant may add (OSO-1630), and request-ness is keyed on the adder:
   * the viewer.
   */
  const pickedMessaging = useUsersMessaging(confirmingAdd ? picked.map((u) => u.id) : []);
  const addRequested = confirmingAdd
    ? picked.filter((_, i) => pickedMessaging[i]?.data?.firstMessageIsRequest === true).map(personName)
    : [];
  const [confirming, setConfirming] = useState<PendingConfirm>(null);
  /**
   * THE ERROR POPOVER IS DISMISSABLE TOO, and that is what bounds it.
   *
   * `error` is only ever cleared at the top of the NEXT action, so a failed
   * mute left the message on screen for the life of the component — and, once
   * the popover started being placed by `useAnchoredPosition` below, left that
   * subscribed to `scroll` and `resize` for just as long, re-measuring on every
   * scroll event. `ChatDock` keeps one of these mounted per open window.
   *
   * One outside click now ends both, which is what a popover should do anyway.
   */
  const triggerRef = useRef<HTMLButtonElement>(null);
  const postCardPush = useSetPostCardPush(conversation.id);
  // Armed only while something of it is on screen: an error under the rename
  // or add dialog is covered by it, and an Escape there is the dialog's.
  const menuRef = useDismissable<HTMLDivElement>(
    menuOpen || (error !== null && nameDraft === null && !addOpen),
    () => {
      setMenuOpen(false);
      setPickingMute(false);
      setError(null);
      // The switch's own failure line goes with the menu: left on the mutation, it would be announced again on every reopen.
      postCardPush.reset();
    },
    { returnFocus: triggerRef },
  );

  /**
   * WHICH WAY THE DROPDOWN OPENS (OSO-555).
   *
   * It was `top-full` and nothing else, which is fine in the page header and
   * useless in the docked chat window: `ChatDock`'s row is `fixed bottom-0`, so
   * a MINIMIZED window is 48px of header sitting on the bottom edge of the
   * screen and "downward" is entirely off it. The menu opened every time; it
   * was just never on screen, which is why it read as doing nothing.
   *
   * Deliberately not a `minimized` special case — a short viewport, or a
   * taller dock header later, is the same bug with no flag to key off. The
   * shared placement maths already answers "does it fit, and if not what
   * gives"; this takes only its verdict and leaves the panels positioned in
   * CSS, since `right-0` alignment against the trigger is already correct and
   * only the vertical side was ever wrong.
   *
   * The error popover shares the verdict rather than measuring itself. It is
   * much shorter than the menu, so it can flip up a little sooner than it had
   * to — never later than it must, which is the direction that matters.
   *
   * NOTHING RENDERS UNTIL `anchored` HAS AN ANSWER. The hook measures in a
   * passive effect, so on the render that opens the menu it is still null; a
   * panel drawn on that frame takes the `top-full` fallback and is painted
   * below the screen edge before the effect flips it — one frame of exactly
   * the bug this fixes. A frame with no menu is invisible; a frame with the
   * menu in the wrong place is not.
   */
  const anchored = useAnchoredPosition(menuRef, menuOpen || error !== null, {
    preferred: "below",
    desiredHeight: MENU_HEIGHT_ESTIMATE,
  });
  const dropdownSide = anchored?.placement === "above" ? "bottom-full mb-1" : "top-full mt-1";

  const mute = useMuteConversation(conversation.id);
  const leave = useLeaveConversation(conversation.id);
  const add = useAddParticipants(conversation.id);
  const rename = useRenameConversation(conversation.id);
  const block = useBlockUser(conversation.id);
  const unblock = useUnblockUser();

  const others = otherParticipants(conversation.participants);
  const primary = others[0];

  // A BLOCK IS ON A PERSON now, not on a conversation — but a group thread has
  // no single "them" to name, so the control stays 1:1. That is a question of
  // whom, not of whether: nothing here decides permission.
  const canBlock = !conversation.isGroup && !!primary;
  // Asked about THIS person rather than filtered out of the inbox's blocked
  // list: that list is cursor-paged behind a "Vis flere" button, so a `.some()`
  // over its first page answered "not blocked" for everyone past row 20 and
  // offered "Bloker bruger" on a thread that was already blocked.
  const { data: blockedNow } = useIsBlocked(primary?.id, canBlock);
  const isBlocked = canBlock && blockedNow === true;
  const blockTargetName = primary ? personName(primary) : null;

  // Who a report defaults to: who brought the viewer in, the creator or
  // whoever added them later (OSO-1630). The roster now INCLUDES the viewer,
  // so that person is found among `others`; when there is nobody (the
  // viewer started it, or that account is gone), fall back to the first
  // other participant rather than letting the server reject the report.
  const sender = conversation.addedBy;
  const reportTarget =
    sender && others.some((u) => u.id === sender.id) ? sender : primary;

  // `can.addParticipants` IS "my seat is accepted, and there is room", decided
  // by the same predicate the route enforces (D11), never re-derived here.
  const canAddParticipants = conversation.can.addParticipants;
  // And `can.rename` IS "my seat is live, and this is either a group thread or
  // one that already HAS a name", decided by the server. Counting participants
  // here would be the same mistake in a new place — and it would be wrong on
  // top of that: a named group that shrinks to two seats keeps its name, and
  // the two who stayed must still be able to change or clear it.
  const canRename = conversation.can.rename;

  const unmuteLabel = useUnmuteLabel(conversation);
  // The row pressed has gone with the step: focus goes to the first duration, once.
  const focusFirstChoice = useCallback((el: HTMLButtonElement | null) => el?.focus(), []);

  /** One of `MUTE_CHOICES`, or `false` to unmute. */
  async function handleMute(choice: MuteChoice | false) {
    setMenuOpen(false);
    setPickingMute(false);
    // The row pressed goes with the menu: back to ⋮, not to the page.
    triggerRef.current?.focus();
    setError(null);
    try {
      await mute.mutateAsync(choice);
    } catch {
      setError(t.muteFailed);
    }
  }

  async function handleUnblock() {
    setMenuOpen(false);
    if (!primary) return;
    setError(null);
    try {
      await unblock.mutateAsync(primary.id);
    } catch {
      setError(t.unblockFailed);
    }
  }

  // Leave and block both end with the current user no longer wanting to look
  // at this conversation, so they share one confirm step and one error
  // message and both call onGone on success.
  const confirmPending =
    (confirming === "leave" && leave.isPending) ||
    (confirming === "block" && block.isPending);

  async function handleConfirmed() {
    const action = confirming;
    setError(null);
    try {
      if (action === "leave") await leave.mutateAsync();
      else if (action === "block" && primary) await block.mutateAsync(primary.id);
      setConfirming(null);
      onGone?.();
    } catch {
      setConfirming(null);
      setError(action === "leave" ? t.leaveFailed : t.blockFailed);
    }
  }

  async function handleRename() {
    if (nameDraft === null) return;
    setError(null);
    try {
      // Blank clears the name and puts the participant list back — the server
      // stores an empty result as `null`, so this is a "remove the name" verb
      // rather than a way to make a header disappear.
      const trimmed = nameDraft.trim();
      await rename.mutateAsync(trimmed === "" ? null : trimmed);
      setNameDraft(null);
    } catch {
      setError(t.renameFailed);
    }
  }

  function closeAdd() {
    setAddOpen(false);
    setPicked([]);
    setAddError(null);
    setConfirmingAdd(false);
  }

  /**
   * A refused add is said IN the dialog, in the server's words ("Alle i en
   * gruppesamtale …, og du deler ingen gruppe med …"): the menu's own error
   * line sits under the dialog's backdrop, where nobody can read it.
   */
  async function handleAdd() {
    setAddError(null);
    try {
      await add.mutateAsync(picked.map((p) => p.id));
      closeAdd();
    } catch (e) {
      setConfirmingAdd(false);
      setAddError(isThetaError(e) && e.status < 500 ? e.message : t.addFailed);
    }
  }

  /**
   * "Opret ny gruppechat i stedet" (OSO-1563): Ny besked with everyone here
   * and the people just picked, so the history stays with the people who had
   * it. A conversation that already has exactly them is shown there in place.
   */
  function startNewGroupChat() {
    // Not the room's AI bots, as "Vælg alle" leaves them out: nobody choosing this means them.
    const ids = [...others.filter((u) => !u.isBot), ...picked].map((u) => u.id);
    closeAdd();
    router.push(newConversationWith(ids));
  }

  const iconSize = compact ? 16 : 20;

  return (
    <div className="relative" ref={menuRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setMenuOpen((prev) => !prev);
          setPickingMute(false);
        }}
        aria-label={t.menuLabel}
        className={`${
          compact ? "p-1" : "p-2"
        } text-subtle-foreground hover:text-gray-900 dark:hover:text-gray-100 hover:bg-muted rounded-lg transition-colors`}
      >
        <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="5" r="1" />
          <circle cx="12" cy="12" r="1" />
          <circle cx="12" cy="19" r="1" />
        </svg>
      </button>

      {menuOpen && anchored && pickingReportTarget && (
        <div
          className={`absolute right-0 ${dropdownSide} w-64 overflow-y-auto bg-surface rounded-xl border border-border shadow-lg py-1 z-50`}
          style={{ maxHeight: Math.min(REPORT_PICKER_MAX_HEIGHT, anchored.maxHeight) }}
        >
          <p className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
            {t.whomToReport}
          </p>
          {others.map((user) => (
            <button
              key={user.id}
              type="button"
              onClick={() => {
                setPickingReportTarget(false);
                setMenuOpen(false);
                report.start(user.id);
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
            >
              {personName(user)}
            </button>
          ))}
          <div className="border-t border-border mt-1 pt-1">
            <button
              type="button"
              onClick={() => setPickingReportTarget(false)}
              className="w-full px-4 py-2.5 text-sm text-left text-muted-foreground hover:bg-surface-2 transition-colors"
            >
              {tc.back}
            </button>
          </div>
        </div>
      )}

      {menuOpen && anchored && pickingMute && (
        <div
          className={`absolute right-0 ${dropdownSide} w-64 overflow-y-auto bg-surface rounded-xl border border-border shadow-lg py-1 z-50`}
          style={{ maxHeight: anchored.maxHeight }}
        >
          {/* The row ⋯'s step heading (`ActionMenu`'s `header`): seen, not read out. */}
          <div aria-hidden="true">
            <DropdownHeader title={t.mute} />
          </div>
          {MUTE_CHOICES.map((choice) => (
            <button
              key={String(choice)}
              ref={choice === MUTE_CHOICES[0] ? focusFirstChoice : undefined}
              type="button"
              onClick={() => void handleMute(choice)}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
            >
              <span className="sr-only">{t.mute}:</span>{" "}
              {t.muteFor(choice)}
            </button>
          ))}
          <div className="border-t border-border mt-1 pt-1">
            <button
              type="button"
              onClick={() => {
                refocusMute.current = true;
                setPickingMute(false);
              }}
              className="w-full px-4 py-2.5 text-sm text-left text-muted-foreground hover:bg-surface-2 transition-colors"
            >
              {tc.back}
            </button>
          </div>
        </div>
      )}

      {menuOpen && anchored && !pickingReportTarget && !pickingMute && (
        <div
          className={`absolute right-0 ${dropdownSide} w-64 overflow-y-auto bg-surface rounded-xl border border-border shadow-lg py-1 z-50`}
          style={{ maxHeight: anchored.maxHeight }}
        >
          {onShowInfo && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onShowInfo();
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="16" x2="12" y2="12" />
                <line x1="12" y1="8" x2="12.01" y2="8" />
              </svg>
              {t.aboutConversation}
            </button>
          )}

          {conversation.can.mute && (
          <button
            type="button"
            ref={(el) => {
              if (el && refocusMute.current) {
                refocusMute.current = false;
                el.focus();
              }
            }}
            onClick={() => (unmuteLabel ? void handleMute(false) : setPickingMute(true))}
            className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {unmuteLabel ?? t.mute}
          </button>
          )}

          {/* A group chat's own switch for the push of a post's card (OSO-1612).
              `null`: it does not apply (no group chat, the group shares no
              posts, or the group's bell already covers this member). The menu
              stays open: the switch is its own receipt. */}
          {conversation.postCardPush !== null && (
            <div className="px-4 py-2.5 text-sm text-foreground">
              <div className="flex items-center justify-between gap-3">
                <span id={`post-card-push-${conversation.id}`}>{t.postCardPush}</span>
                <Switch
                  aria-labelledby={`post-card-push-${conversation.id}`}
                  checked={postCardPush.isPending ? postCardPush.variables : conversation.postCardPush}
                  onChange={(on) => postCardPush.mutate(on)}
                />
              </div>
              {/* Under its own row: the menu's shared error box opens over the menu. */}
              {postCardPush.isError && (
                <p role="alert" className="mt-1 text-xs text-destructive">
                  {t.muteFailed}
                </p>
              )}
            </div>
          )}

          {canRename && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setNameDraft(conversation.name ?? "");
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
                <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
              </svg>
              {conversation.name ? t.rename : t.giveName}
            </button>
          )}

          {canAddParticipants && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setAddOpen(true);
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
                <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="8.5" cy="7" r="4" />
                <line x1="20" y1="8" x2="20" y2="14" />
                <line x1="23" y1="11" x2="17" y2="11" />
              </svg>
              {t.addParticipants}
            </button>
          )}

          {/* A group conversation's invitation link and QR code (OSO-1713). */}
          {conversation.can.inviteLink && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setInviteOpen(true);
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
              {ti.inviteWithLink}
            </button>
          )}

          {/* The block/report/leave section only when it has a row: a note to
              yourself has none of them, and an empty section drew a divider
              under its one row. */}
          {(canBlock || conversation.can.report || conversation.can.leave) && (
          <div className="border-t border-border mt-1 pt-1">
            {canBlock &&
              (isBlocked ? (
                <button
                  type="button"
                  onClick={handleUnblock}
                  disabled={unblock.isPending}
                  className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-foreground hover:bg-surface-2 transition-colors disabled:opacity-50"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-subtle-foreground">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="9 12 12 15 16 10" />
                  </svg>
                  {t.unblock}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setConfirming("block");
                  }}
                  className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-destructive hover:bg-destructive-muted transition-colors"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                  </svg>
                  {t.blockUser}
                </button>
              ))}

            {conversation.can.report && (
            <button
              type="button"
              onClick={() => {
                if (conversation.isGroup) {
                  // Whom? Guessing here is what made a group report land on
                  // whoever happened to be listed first.
                  setPickingReportTarget(true);
                  return;
                }
                setMenuOpen(false);
                report.start(reportTarget?.id);
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-destructive hover:bg-red-50 dark:hover:bg-red-950 transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                <line x1="4" y1="22" x2="4" y2="15" />
              </svg>
              {conversation.isGroup ? t.reportParticipant : t.reportSpam}
            </button>
            )}

            {conversation.can.leave && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setConfirming("leave");
              }}
              className="flex items-center gap-3 w-full px-4 py-2.5 text-sm text-left text-destructive hover:bg-red-50 dark:hover:bg-red-950 transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              {t.leaveConversation}
            </button>
            )}
          </div>
          )}
        </div>
      )}

      {error && anchored && (
        <p role="alert" className={`absolute right-0 ${dropdownSide} w-56 text-xs text-destructive bg-surface rounded-lg border border-red-200 dark:border-red-900 px-3 py-2 shadow-lg z-50`}>
          {error}
        </p>
      )}

      {nameDraft !== null && (
        <Dialog open onClose={rename.isPending ? undefined : () => setNameDraft(null)} align="top">
          {/* The ✕ is held while the name is being saved, as "Annullér" was. */}
          <DialogHeader onClose={() => setNameDraft(null)} closeDisabled={rename.isPending}>
            <DialogTitle>{t.nameDialog}</DialogTitle>
            <p className="text-xs text-subtle-foreground">{t.nameIntro}</p>
          </DialogHeader>
          <DialogBody>
            <Input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              maxLength={MAX_NAME_LENGTH}
              placeholder={conversationTitle(
                { name: null, participants: conversation.participants },
                { locale },
              )}
              aria-label={t.nameField}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleRename();
                }
              }}
            />
          </DialogBody>
          <DialogFooter>
            <Button onClick={handleRename} disabled={rename.isPending}>
              {rename.isPending ? tc.saving : tc.save}
            </Button>
          </DialogFooter>
        </Dialog>
      )}

      {/* A Dialog like the rest, so it has the trap, Escape and backdrop
          they have; every way out drops what was picked. */}
      <Dialog open={addOpen} onClose={add.isPending ? undefined : closeAdd} align="top">
        {confirmingAdd ? (
          <>
            {/* The question in place of the picker, in the same dialog: one
                layer, so Escape and the ✕ still mean "never mind". */}
            <DialogHeader onClose={closeAdd} closeDisabled={add.isPending}>
              <DialogTitle>{t.addSeesHistory(picked.map(personName))}</DialogTitle>
              {/* OSO-1576: the newcomers with no prior contact get it as a request. */}
              {addRequested.length > 0 && (
                <p className="text-sm text-muted-foreground">{t.addAsRequest(addRequested)}</p>
              )}
            </DialogHeader>
            <DialogFooter className="flex-wrap">
              <Button variant="ghost" onClick={closeAdd} disabled={add.isPending}>
                {tc.cancel}
              </Button>
              <Button variant="outline" onClick={startNewGroupChat} disabled={add.isPending}>
                {t.newGroupChatInstead}
              </Button>
              <Button onClick={handleAdd} disabled={add.isPending} autoFocus>
                {add.isPending ? t.adding : t.addAnyway}
              </Button>
            </DialogFooter>
          </>
        ) : (
        <>
        <DialogHeader onClose={closeAdd}>
          <DialogTitle>{t.addParticipants}</DialogTitle>
        </DialogHeader>
        {/* Not scrolling: the picker's suggestions hang below the field, over the footer. */}
        <DialogBody scroll={false}>
          <ParticipantPicker
            value={picked}
            onChange={setPicked}
            excludeIds={conversation.participants.map((p) => p.user.id)}
            maxOthers={Math.max(0, MAX_PARTICIPANTS - conversation.participantCount)}
            autoFocus
          />
          {addError && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {addError}
            </p>
          )}
          <div className="flex flex-wrap gap-1 mt-2 empty:hidden">
            {conversation.sharedGroups
              .filter((g) => g.members.length === others.length)
              .map(({ group }) => (
                <PickGroup
                  key={group.id}
                  group={group}
                  excluded={[...conversation.participants.map((p) => p.user.id), ...picked.map((p) => p.id)]}
                  room={MAX_PARTICIPANTS - conversation.participantCount - picked.length}
                  onPick={(users) => setPicked([...picked, ...users])}
                />
              ))}
          </div>
        </DialogBody>
        <DialogFooter>
          <button
            type="button"
            onClick={() => {
              setAddError(null);
              setConfirmingAdd(true);
            }}
            disabled={picked.length === 0}
            className={`px-4 py-2 text-sm font-medium text-primary-solid-foreground bg-primary-solid ${BUTTON_EDGE} rounded-xl hover:bg-primary-solid-hover transition-colors disabled:opacity-50`}
          >
            {tc.add}
          </button>
        </DialogFooter>
        </>
        )}
      </Dialog>

      {inviteOpen && (
        <ConversationInviteDialog
          conversationId={conversation.id}
          name={conversationTitle(conversation, { locale })}
          onClose={() => setInviteOpen(false)}
        />
      )}

      {report.dialog}

      <ConfirmDialog
        open={confirming !== null}
        title={confirming === "block" ? t.blockTitle(blockTargetName) : t.leaveTitle}
        description={
          confirming === "block"
            ? t.blockBody(blockTargetName)
            : conversation.isGroup
              ? t.leaveBody
              : t.leaveBodyDirect
        }
        confirmLabel={confirming === "block" ? t.block : t.leave}
        pending={confirmPending}
        pendingLabel={confirming === "block" ? t.blocking : t.leaving}
        onConfirm={handleConfirmed}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}

/**
 * "Vælg alle fra <gruppe>" in the add dialog (OSO-910): the members of a group
 * the whole room shares who are not in it yet — the room's own group. Since
 * OSO-1576 the route no longer needs one group to hold everyone, so this is a
 * choice of which groups to offer, not the add's rule (each newcomer is
 * decided as a recipient of the adder). Hidden when that is nobody, or more
 * than the cap leaves room for.
 */
function PickGroup({
  group,
  excluded,
  room,
  onPick,
}: {
  group: GroupSummary;
  excluded: number[];
  room: number;
  onPick: (users: UserSummary[]) => void;
}) {
  const t = useT(m);
  const everyone = useGroupRecipients(group.slug);
  const addable =
    everyone && !everyone.hasMore
      ? everyone.items.filter((u) => !u.isBot && !excluded.includes(u.id))
      : [];
  if (addable.length === 0 || addable.length > room) return null;
  return (
    <Button variant="ghost" size="sm" onClick={() => onPick(addable)}>
      {t.selectAllFrom(group.name)}
    </Button>
  );
}
