import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { formatCount } from "../../../next-app/lib/counts";
import { diffInvitees, MAX_INVITEES, parseInviteEmails, type ParsedInviteEmails } from "../../../next-app/lib/inviteEmails";
import m from "../../../next-app/lib/i18n/messages/eventAttendanceAdmin";
import { serverMessage } from "../comments/hooks";
import { useApi } from "../dm/hooks";
import { useTheme, type Theme } from "../ui/theme";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useLocale, useT } from "../i18n";
import { Ionicons } from "../ui/icons";
import { Text, TextInput } from "../ui/Text";
import { LiveText, sayOnIos } from "../ui/LiveText";
import type { EventDoc } from "./api";
import { selectIn } from "./MarkdownField";

// A list of addresses reads as one in a fixed-width face.
const MONO = Platform.select({ ios: "Courier", default: "monospace" });
import { eventsKey } from "./EventList";

type InviteeList = components["schemas"]["InviteeList"];
type InviteeStatus = InviteeList["invitees"][number]["status"];

/** Whether a parsed list can be sent: nothing unreadable in it, and not over the cap (the web's `inviteListProblem`). */
export function inviteListProblem(parsed: ParsedInviteEmails): "invalid" | "tooMany" | null {
  if (parsed.invalid.length > 0) return "invalid";
  if (parsed.valid.length > MAX_INVITEES) return "tooMany";
  return null;
}

/** How many problem lines are named under the box; the count says the rest. */
const PROBLEMS_SHOWN = 50;

/**
 * THE INVITED E-MAILS, TYPED OR PASTED (the web's InviteListInput,
 * next-app/components/EventInviteListField.tsx): previewed as they will be
 * saved, every problem named by its line, and a tap on "Linje N" selects
 * that line in the box. Controlled, so a new event holds its list in the
 * form and sends it once the event is saved.
 */
export function InviteListInput({ value, onChange, parsed }: { value: string; onChange: (v: string) => void; parsed: ParsedInviteEmails }) {
  const t = useTheme();
  const tm = useT(m);
  const locale = useLocale();
  const box = useRef<TextInput>(null);
  const problem = inviteListProblem(parsed);
  const invalidCount = parsed.invalid.reduce((n, l) => n + l.entries.length, 0);
  const goToLine = (line: number) => {
    const lines = value.split("\n");
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    box.current?.focus();
    selectIn(box.current, start, start + (lines[line - 1]?.length ?? 0));
  };
  /** One problem: "Linje N" to tap (a whole 44pt row), then what is wrong on it. */
  const problemRow = (key: string, line: number, color: string, text: string) => (
    <View key={key} style={styles.problem}>
      <Pressable onPress={() => goToLine(line)} accessibilityRole="button" accessibilityLabel={tm.goToLine(line)} style={styles.lineButton}>
        <Text style={[styles.help, { color, textDecorationLine: "underline", fontWeight: "500" }]}>{tm.lineN(line)}</Text>
      </Pressable>
      <Text style={[styles.help, { color, flexShrink: 1 }]}>: {text}</Text>
    </View>
  );

  return (
    <View style={styles.pad}>
      <Text style={[styles.label, { color: t.muted }]}>{tm.inviteListLabel}</Text>
      <Text style={[styles.help, { color: t.muted }]}>{tm.inviteListHelp}</Text>
      <TextField
        ref={box}
        multiline
        value={value}
        onChangeText={onChange}
        accessibilityLabel={tm.inviteListLabel}
        accessibilityHint={tm.inviteListHelp}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        keyboardType="email-address"
        style={styles.box}
      />
      <Text accessibilityLiveRegion="polite" style={[styles.help, { color: t.muted }]}>
        {tm.preview(parsed.valid.length, invalidCount, parsed.duplicates.length)}
      </Text>
      {parsed.invalid.length > 0 && (
        <View>
          <Text style={[styles.help, { color: t.danger }]}>{tm.invalidEntries}</Text>
          {parsed.invalid.slice(0, PROBLEMS_SHOWN).map((l) => problemRow(String(l.line), l.line, t.danger, l.entries.join(" ")))}
          {parsed.invalid.length > PROBLEMS_SHOWN && <Text style={[styles.help, { color: t.danger }]}>…</Text>}
        </View>
      )}
      {parsed.duplicates.length > 0 && (
        <View>
          <Text style={[styles.help, { color: t.muted }]}>{tm.duplicatesHeading}</Text>
          {parsed.duplicates.slice(0, PROBLEMS_SHOWN).map((d) =>
            problemRow(d.line + d.email, d.line, t.muted, `${d.email} (${tm.alsoOnLine(d.firstLine)})`),
          )}
          {parsed.duplicates.length > PROBLEMS_SHOWN && <Text style={[styles.help, { color: t.muted }]}>…</Text>}
        </View>
      )}
      {problem === "tooMany" && <Text style={[styles.help, { color: t.danger }]}>{tm.tooMany(formatCount(MAX_INVITEES, locale))}</Text>}
    </View>
  );
}

const listText = (list: InviteeList) => list.invitees.map((i) => i.email).join("\n");

/**
 * AN INVITE-ONLY EVENT'S LIST, SAVED ON ITS OWN BUTTON (the web's
 * EventInviteListManager): the server's list in the box, the +/− against it
 * before Gem listen (the save REPLACES the list), then who has answered.
 */
export function EventInviteListManager({ event }: { event: EventDoc }) {
  const t = useTheme();
  const tm = useT(m);
  const api = useApi();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["event", event.id, "invitees"],
    queryFn: async () => (await api.eventInvitees(event.id)).data,
  });
  const [text, setText] = useState<string | null>(null);
  const [result, setResult] = useState<components["schemas"]["ReplaceInviteesResult"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Seeded once, from the first list: a refetch must not take what is being typed.
  const list = query.data;
  if (list && text === null) setText(listText(list));

  const deferred = useDeferredValue(text ?? "");
  const parsed = useMemo(() => parseInviteEmails(deferred), [deferred]);
  const current = useMemo(() => list?.invitees.map((i) => i.email) ?? [], [list]);
  const diff = useMemo(() => diffInvitees(current, parsed.valid), [current, parsed.valid]);
  const problem = inviteListProblem(parsed);
  const changed = diff.added.length > 0 || diff.removed.length > 0;

  if (query.isPending) return <Text style={[styles.help, styles.pad, { color: t.muted }]}>{tm.loadingList}</Text>;
  if (!list) return <Text accessibilityRole="alert" style={[styles.help, styles.pad, { color: t.danger }]}>{tm.listUnreadable}</Text>;

  const submit = async () => {
    setError(null);
    setResult(null);
    // The box as it is now, not the deferred parse: the save replaces the list.
    const latest = parseInviteEmails(text ?? "");
    const latestProblem = inviteListProblem(latest);
    if (latestProblem === "invalid") {
      setError(tm.fixInvalid);
      // Said at each press: a second press leaves the same text standing.
      return sayOnIos(tm.fixInvalid);
    }
    if (latestProblem) return;
    setSaving(true);
    try {
      const saved = (await api.saveEventInvitees(event.id, latest.valid)).data;
      qc.setQueryData<InviteeList>(["event", event.id, "invitees"], { invitees: saved.invitees, counts: saved.counts });
      // The counts, the attendees and the requests may all have moved.
      void qc.invalidateQueries({ queryKey: ["event", event.id] });
      void qc.invalidateQueries({ queryKey: eventsKey });
      setResult(saved);
      setText(listText(saved));
    } catch (e) {
      const said = serverMessage(e, tm.listFailed);
      setError(said);
      sayOnIos(said);
    }
    setSaving(false);
  };

  const enabled = changed && problem === null && !saving;
  return (
    <View>
      <InviteListInput value={text ?? ""} onChange={setText} parsed={parsed} />
      <View style={styles.pad}>
        {changed ? (
          <>
            <Text accessibilityLabel={`${tm.diffLabel}: ${tm.diff(diff.added.length, diff.removed.length)}`} style={{ color: t.text, fontSize: 14, fontWeight: "600" }}>
              {tm.diff(diff.added.length, diff.removed.length)}
            </Text>
            <EmailDisclosure t={t} summary={tm.addedList(diff.added.length)} emails={diff.added} />
            <EmailDisclosure t={t} summary={tm.removedList(diff.removed.length)} emails={diff.removed} />
          </>
        ) : (
          <Text style={[styles.help, { color: t.muted }]}>{tm.noChanges}</Text>
        )}
        <Button label={tm.saveList} onPress={() => void submit()} disabled={!enabled && !saving} busy={saving} style={styles.save} />
        {result && (
          <LiveText style={[styles.help, { color: t.text }]}>
            {tm.savedList(result.added, result.removed, result.autoApproved)}
          </LiveText>
        )}
        {error && (
          <LiveText quietOnIos accessibilityRole="alert" style={[styles.help, { color: t.danger }]}>
            {error}
          </LiveText>
        )}
      </View>
      <InviteeStatusList list={list} />
    </View>
  );
}

/** The web's `<details>`: a count that opens onto the addresses. */
function EmailDisclosure({ t, summary, emails }: { t: Theme; summary: string; emails: string[] }) {
  const [open, setOpen] = useState(false);
  if (emails.length === 0) return null;
  return (
    <View>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.disclosure}>
        <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={14} color={t.muted} />
        <Text style={[styles.help, { color: t.muted }]}>{summary}</Text>
      </Pressable>
      {open && emails.map((e) => <Text key={e} style={[styles.mono, { color: t.text }]}>{e}</Text>)}
    </View>
  );
}

/** Rows drawn at first, and added per "Vis flere". */
const PAGE = 100;

/** WHO ON THE LIST HAS ANSWERED, with the counts, filtered and drawn a page at a time (the web's InviteeStatusList). */
function InviteeStatusList({ list }: { list: InviteeList }) {
  const t = useTheme();
  const tm = useT(m);
  const locale = useLocale();
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE);
  const needle = useDeferredValue(filter.trim().toLowerCase());
  const matches = useMemo(() => (needle ? list.invitees.filter((i) => i.email.includes(needle)) : list.invitees), [list.invitees, needle]);
  const status: Record<InviteeStatus, { text: string; color: string }> = {
    attending: { text: tm.statusAttending, color: t.primary },
    declined: { text: tm.statusDeclined, color: t.danger },
    not_responded: { text: tm.statusNotResponded, color: t.muted },
  };
  const n = (count: number) => formatCount(count, locale);
  return (
    <View style={[styles.pad, styles.status, { borderTopColor: t.border }]}>
      <Text accessibilityRole="header" style={[styles.label, { color: t.muted }]}>{tm.statusHeading}</Text>
      <Text style={{ color: t.text, fontSize: 15 }}>{tm.attendingOf(n(list.counts.attending), n(list.counts.total))}</Text>
      <Text style={[styles.help, { color: t.muted }]}>{tm.restCounts(n(list.counts.declined), n(list.counts.notResponded))}</Text>
      {list.invitees.length === 0 ? (
        <Text style={[styles.help, { color: t.muted }]}>{tm.noInvitees}</Text>
      ) : (
        <>
          <TextField
            value={filter}
            onChangeText={(v) => {
              setFilter(v);
              setShown(PAGE);
            }}
            placeholder={tm.filterInvitees}
            accessibilityLabel={tm.filterInvitees}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {matches.length === 0 ? (
            <Text style={[styles.help, { color: t.muted }]}>{tm.noMatches}</Text>
          ) : (
            matches.slice(0, shown).map((i) => (
              <View key={i.email} style={styles.invitee} accessible accessibilityLabel={`${i.email}, ${status[i.status].text}`}>
                <Text numberOfLines={1} style={[styles.mono, { color: t.text, flex: 1 }]}>{i.email}</Text>
                <Text style={{ color: status[i.status].color, fontSize: 13, fontWeight: "500" }}>{status[i.status].text}</Text>
              </View>
            ))
          )}
          {matches.length > shown && (
            <Pressable onPress={() => setShown((s) => s + PAGE * 5)} accessibilityRole="button" style={styles.more}>
              <Text style={{ color: t.primary, fontSize: 15, fontWeight: "500" }}>{tm.showMoreInvitees(n(Math.min(PAGE * 5, matches.length - shown)))}</Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
  label: { fontSize: 13, fontWeight: "500" },
  help: { fontSize: 13, fontWeight: "400", lineHeight: 18 },
  box: { minHeight: 140, maxHeight: 240, fontSize: 13, fontFamily: MONO },
  mono: { fontSize: 13, fontFamily: MONO },
  save: { marginTop: 6 },
  problem: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
  lineButton: { minHeight: 44, justifyContent: "center" },
  disclosure: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 },
  status: { borderTopWidth: StyleSheet.hairlineWidth },
  invitee: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 },
  more: { minHeight: 44, justifyContent: "center" },
});
