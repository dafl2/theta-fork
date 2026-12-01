import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet } from "react-native";

import { errorCode } from "../auth/http";
import { FEED_KEY } from "../cachePolicy";
import { useApi } from "../dm/hooks";
import { ApiError } from "../dm/transport";
import { useTheme, type Theme } from "../ui/theme";
import { ActionSheet } from "../group/ActionSheet";
import { applyRsvpToCards } from "../post/hooks";
import { translate, useLocale, useT, type Locale } from "../i18n";
import m from "../i18n/messages/events";
import attendance from "../../../next-app/lib/i18n/messages/eventAttendance";
import { Text } from "../ui/Text";
import { Ionicons } from "../ui/icons";
import type { EventDoc, RsvpStatus } from "./api";
import { eventsKey } from "./EventList";
import { useShell } from "../shell/Shell";
import { gateBlocks } from "../verification/gate";
import { useVerificationGate } from "../verification/useVerificationGate";

export const RSVP: { value: RsvpStatus; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: "going", icon: "checkmark" },
  { value: "interested", icon: "star-outline" },
  { value: "not_going", icon: "close" },
];

/** The web's EventRsvpButton errors, by the refusal's code. */
export function rsvpError(e: unknown, locale: Locale): string {
  const t = translate(m, locale);
  const code = e instanceof ApiError ? errorCode(e.body) : null;
  if (code === "eventAtCapacity") return t.fullyBooked;
  if (code === "membershipRequired") return t.membershipRequired;
  // Invite-only and not on the list (spec 2026-10-30): the page's offer was stale.
  if (code === "approvalRequired") return translate(attendance, locale).approvalRequired;
  return t.somethingWentWrong;
}

/**
 * THE ANSWER, the web's components/EventRsvpButton.tsx: one button showing
 * the current answer ("Tilmeld / Interesseret" before there is one, naming the
 * menu's maybe: people tapped the star count beside it, OSO-1547), and an action sheet of
 * Deltager / Interesseret / Kan ikke / Fjern mit svar (divergence 51). The
 * event page draws it, and an event's card in the feeds the same (OSO-1236).
 *
 * The answer is the complete summary: spliced into the event and onto its
 * feed cards (`applyRsvpToCards`, OSO-1209), no optimistic mirror for a
 * refused "going" (capacity, 409) to leave standing. Full meanwhile, the
 * event and the feeds are re-read so Deltager stops being offered.
 */
export function EventRsvpButton({
  eventId,
  myRsvp,
  canRsvpGoing,
  openSignup = false,
}: {
  eventId: number;
  /**
   * The event takes sign-ups from people with no account (OSO-785). An account that is read-only
   * until verified (OSO-1577) signs up there too, as a guest: the web's /tilmeld page, in the app.
   */
  openSignup?: boolean;
  myRsvp: RsvpStatus | null;
  /** `event.can.rsvpGoing`: false when the event is full, true for whoever holds a seat. */
  canRsvpGoing: boolean;
}) {
  const t = useTheme();
  const tm = useT(m);
  const locale = useLocale();
  const api = useApi();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const current = RSVP.find((o) => o.value === myRsvp);
  const currentLabel = current ? tm.rsvp(current.value) : tm.signUp;
  const rc = rsvpColors(t, myRsvp);

  const { openPath } = useShell();
  const { readOnly } = useVerificationGate();
  // Read-only with no answer yet: the guest sign-up where the event has one, else the verification sheet.
  // With an answer the choices open, since taking it back is still theirs to do.
  const press = () => {
    if (readOnly && !myRsvp) return openSignup ? openPath(`/begivenheder/${eventId}/tilmeld`) : void gateBlocks();
    setOpen(true);
  };

  const rsvp = async (status: RsvpStatus | null) => {
    if (status !== null && gateBlocks()) return;
    setBusy(true);
    try {
      const state = (await api.rsvp(eventId, status)).data;
      // The event page's key (EventScreen's `eventKey`).
      qc.setQueryData<EventDoc>(["event", eventId], (old) => (old ? { ...old, ...state } : old));
      applyRsvpToCards(qc, eventId, state);
      void qc.invalidateQueries({ queryKey: ["event", eventId, "rsvps"] });
      void qc.invalidateQueries({ queryKey: eventsKey });
    } catch (err) {
      const code = err instanceof ApiError ? errorCode(err.body) : null;
      // Full, or invite-only and not on the list (403 approvalRequired): the
      // re-read event and cards stop offering it ("Anmod om at deltage" on the page).
      if (code === "eventAtCapacity" || code === "approvalRequired") {
        void qc.invalidateQueries({ queryKey: ["event", eventId] });
        void qc.invalidateQueries({ queryKey: FEED_KEY });
        // Every group's posts (`[...groupKey(slug), "posts"]`): the card may be in any of them.
        void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "group" && q.queryKey[2] === "posts" });
      }
      Alert.alert(rsvpError(err, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Pressable
        onPress={press}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={tm.moreChoices(currentLabel)}
        style={({ pressed }) => [styles.rsvp, { backgroundColor: rc.backgroundColor, borderColor: rc.borderColor, borderWidth: 1 }, pressed && { opacity: 0.85 }]}
      >
        {busy ? (
          <ActivityIndicator color={rc.color} />
        ) : (
          <Ionicons name={current?.icon ?? "add"} size={18} color={rc.color} />
        )}
        <Text style={{ color: rc.color, fontSize: 16, fontWeight: "600" }}>{currentLabel}</Text>
        <Ionicons name="chevron-down" size={16} color={rc.color} />
      </Pressable>
      <ActionSheet
        open={open}
        onClose={() => setOpen(false)}
        title={tm.areYouGoing}
        actions={[
          ...RSVP.map((o) => {
            // A seat-holder keeps "Deltager" on a full event (can.rsvpGoing stays true for them).
            const full = o.value === "going" && !canRsvpGoing && myRsvp !== "going";
            return {
              label: tm.rsvp(o.value),
              icon: o.icon,
              selected: o.value === myRsvp,
              disabled: full,
              hint: full ? tm.fullyBooked : undefined,
              onPress: () => void (o.value !== myRsvp && rsvp(o.value)),
            };
          }),
          ...(myRsvp ? [{ label: tm.removeMyAnswer, icon: "remove-circle-outline" as const, destructive: true, onPress: () => void rsvp(null) }] : []),
        ]}
      />
    </>
  );
}

function rsvpColors(t: Theme, status: RsvpStatus | null) {
  // Green yes, amber maybe, red no — as on the web; the icon tells them apart without colour.
  if (status === "going") return { backgroundColor: t.greenBg, color: t.green, borderColor: t.greenBorder };
  if (status === "interested") return { backgroundColor: t.warnBg, color: t.warn, borderColor: t.warnBorder };
  if (status === "not_going") return { backgroundColor: t.dangerBg, color: t.danger, borderColor: t.dangerBorder };
  return { backgroundColor: t.primaryMuted, color: t.primary, borderColor: t.primaryBorder };
}

const styles = StyleSheet.create({
  // EventScreen's `rsvp`, which its "Bliv medlem" button keeps.
  rsvp: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 46, minWidth: 168, borderRadius: 10, paddingHorizontal: 16 },
});
