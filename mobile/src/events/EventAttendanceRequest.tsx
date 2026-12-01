import { gateBlocks } from "../verification/gate";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";

import { useApi } from "../dm/hooks";
import { ApiError } from "../dm/transport";
import { useTheme, type Theme } from "../ui/theme";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { ListScreen } from "../ui/List";
import { applyRsvpToCards } from "../post/hooks";
import { useSettingsPush } from "../settings/hooks";
import { useT } from "../i18n";
import { Text } from "../ui/Text";
import { LiveText } from "../ui/LiveText";
import attendance from "../../../next-app/lib/i18n/messages/eventAttendance";
import type { EventDoc } from "./api";
import { NOTE_MAX, applyAttendanceState, noteToSend, requestErrorKind, type AttendanceRequestState, type MyAttendanceRequest } from "./attendance";
import { eventsKey } from "./EventList";

/** What the request's page tells the event page under it as it closes. One page at a time, so one listener. */
let waiting: ((outcome: "sent" | "conflict") => void) | null = null;

function told(outcome: "sent" | "conflict") {
  const heard = waiting;
  waiting = null;
  heard?.(outcome);
}

/** An answer into the event and onto its feed cards, and the event re-read behind it. */
function useAttendanceCache(eventId: number) {
  const qc = useQueryClient();
  const reread = () => {
    // The event page's key (EventScreen's `eventKey`), its attendee lists under it, and the lists.
    void qc.invalidateQueries({ queryKey: ["event", eventId] });
    void qc.invalidateQueries({ queryKey: eventsKey });
  };
  const apply = (state: AttendanceRequestState) => {
    qc.setQueryData<EventDoc>(["event", eventId], (old) => applyAttendanceState(old, state));
    applyRsvpToCards(qc, eventId, { rsvpSummary: state.rsvpSummary, myRsvp: state.myRsvp });
    reread();
  };
  return { apply, reread };
}

/**
 * THE ATTENDEE'S SIDE OF AN INVITE-ONLY EVENT, NATIVE (the web's
 * components/EventAttendanceRequest.tsx; spec 2026-10-30), in the answer's
 * place on the event page:
 *  - `canRequest`: "Anmod om at deltage", opening its page
 *    (AttendanceRequestScreen) with an optional note to the organisers (≤ 500);
 *  - a PENDING request: "afventer arrangørernes svar", the note as sent and
 *    "Træk anmodning tilbage";
 *  - a DECLINED one: "blev afvist" and the organisers' message, no actions.
 *
 * The answer (`AttendanceRequestState`) is spliced into the event and onto
 * its feed cards, and the event is re-read behind it. The words are a live
 * region on Android and announced on iOS, as the web's `role="status"`.
 */
export function EventAttendanceRequest({
  eventId,
  request,
  canRequest,
}: {
  eventId: number;
  /** `event.myAttendanceRequest`. */
  request: MyAttendanceRequest | null;
  /** `event.can.requestAttendance`. */
  canRequest: boolean;
}) {
  const t = useTheme();
  const ta = useT(attendance);
  const api = useApi();
  const push = useSettingsPush();
  const { apply } = useAttendanceCache(eventId);
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const status = request?.status ?? null;

  const openRequest = () => {
    // Read-only until verified (OSO-1577): the sheet, before the page with its note field.
    if (gateBlocks()) return;
    setError(null);
    // The page says how it went: a conflict is told here, on the re-read event.
    waiting = (outcome) => (outcome === "sent" ? setWithdrawn(false) : setError(ta.requestConflict));
    push(`/begivenheder/${eventId}/anmod`);
  };

  const withdraw = async () => {
    setWithdrawing(true);
    setError(null);
    try {
      apply((await api.withdrawAttendanceRequest(eventId)).data);
      setWithdrawn(true);
      AccessibilityInfo.announceForAccessibility(ta.requestWithdrawn);
    } catch {
      setError(ta.somethingWentWrong);
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <View style={styles.root}>
      <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
        {status === "pending" && request ? (
          <>
            <Text style={[styles.heading, { color: t.text }]}>{ta.pendingHeading}</Text>
            {request.note ? <Quoted t={t} label={ta.yourNote} text={request.note} /> : null}
          </>
        ) : status === "declined" && request ? (
          <>
            <Text style={[styles.heading, { color: t.text }]}>{ta.declinedHeading}</Text>
            {request.responseMessage ? <Quoted t={t} label={ta.messageFromOrganisers} text={request.responseMessage} /> : null}
          </>
        ) : withdrawn ? (
          <Text style={{ color: t.muted, fontSize: 14, fontWeight: "400" }}>{ta.requestWithdrawn}</Text>
        ) : null}
      </View>

      {status === "pending" ? (
        <Button
          label={withdrawing ? ta.withdrawing : ta.withdrawRequest}
          variant="secondary"
          icon="arrow-undo-outline"
          onPress={() => void withdraw()}
          busy={withdrawing}
          style={styles.button}
        />
      ) : status === null && canRequest ? (
        <Button label={ta.requestToAttend} icon="mail-outline" onPress={openRequest} style={styles.button} />
      ) : null}
      {status === "pending" ? (
        <Text style={{ color: t.muted, fontSize: 13, fontWeight: "400" }}>{ta.otherEmailHint}</Text>
      ) : null}

      {error ? (
        <LiveText style={{ color: t.danger, fontSize: 14, fontWeight: "400" }}>
          {error}
        </LiveText>
      ) : null}
    </View>
  );
}

/**
 * "Anmod om at deltage", a task page over the event (OSO-1311): an optional
 * note to the organisers, labelled with their question when they asked one
 * (OSO-1340). Sent, the page closes on the event, which shows the request
 * as pending. A conflict (already answered, no longer open) closes it too,
 * and the re-read event says so; any other failure stays here with the note.
 */
export function AttendanceRequestScreen({ id: eventId }: { id: number }) {
  const t = useTheme();
  const ta = useT(attendance);
  const api = useApi();
  const qc = useQueryClient();
  const navigation = useNavigation();
  const { apply, reread } = useAttendanceCache(eventId);
  // The question off the event page under this one.
  const [question] = useState(() => qc.getQueryData<EventDoc>(["event", eventId])?.requestQuestion ?? null);
  const noteLabel = question ? ta.questionLabel(question) : ta.noteLabel;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Left while the request was on its way: it still lands and is told, but there is no page to close.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({ title: ta.requestDialogTitle });
  }, [navigation, ta]);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      apply((await api.requestAttendance(eventId, noteToSend(note))).data);
      told("sent");
      if (alive.current) navigation.goBack();
      AccessibilityInfo.announceForAccessibility(ta.pendingHeading);
    } catch (err) {
      if (requestErrorKind(err instanceof ApiError ? err.status : undefined) === "conflict") {
        // The re-read event shows where they stand; said there, not here.
        reread();
        told("conflict");
        if (alive.current) navigation.goBack();
      } else if (alive.current) {
        setError(ta.somethingWentWrong);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <ListScreen contentContainerStyle={styles.page}>
      <Text style={{ color: t.muted, fontSize: 15, fontWeight: "400" }}>{ta.requestDialogIntro}</Text>
      {/* The label is visible and is the field's name; the limit is read with it. */}
      <Text style={[styles.label, { color: t.muted }]}>{noteLabel}</Text>
      <TextField
        value={note}
        onChangeText={setNote}
        multiline
        maxLength={NOTE_MAX}
        accessibilityLabel={noteLabel}
        accessibilityHint={ta.noteLimit(NOTE_MAX)}
        editable={!busy}
        style={styles.note}
      />
      <Text importantForAccessibility="no" accessibilityElementsHidden style={{ color: t.subtle, fontSize: 12, fontWeight: "400", alignSelf: "flex-end" }}>
        {ta.noteCount(note.length, NOTE_MAX)}
      </Text>
      {error ? (
        <LiveText style={{ color: t.danger, fontSize: 14, fontWeight: "400" }}>
          {error}
        </LiveText>
      ) : null}
      <Button label={busy ? ta.sending : ta.sendRequest} onPress={() => void send()} busy={busy} style={styles.commit} />
    </ListScreen>
  );
}

/** "Din besked" / "Besked fra arrangørerne" and the words, as written. */
function Quoted({ t, label, text }: { t: Theme; label: string; text: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: t.muted, fontSize: 14, fontWeight: "400" }}>{label}</Text>
      <Text selectable style={{ color: t.text, fontSize: 14, fontWeight: "400" }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // In the answer's wrapping row: as wide as the words need, the counts wrapping under it.
  root: { gap: 8, flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0 },
  heading: { fontSize: 15, fontWeight: "600" },
  button: { alignSelf: "flex-start" },
  page: { paddingHorizontal: 20, gap: 6 },
  label: { fontSize: 13, fontWeight: "600", marginTop: 10 },
  note: { minHeight: 100 },
  commit: { marginTop: 8 },
});
