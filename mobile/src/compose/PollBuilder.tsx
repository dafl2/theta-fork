import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";

import type { Theme } from "../ui/theme";
import { ButtonRow, ChoiceRow, Section, SwitchRow } from "../ui/List";
import { Text, TextInput } from "../ui/Text";
import { advancedIssue, canAdd, closeAtOf, dayOffsetOf, hasContent, hasDuplicates, MAX_OPTIONS, MIN_OPTIONS, type PollDraft, type PollResults } from "./poll";
import { useT } from "../i18n";
import m from "../i18n/messages/compose";
import { Ionicons } from "../ui/icons";

const RESULTS: PollResults[] = ["always", "on_vote", "on_close", "staff_only"];
/** The chooser offers the next 30 days (spec §2.8: no date-picker dependency). */
const DAYS = 30;
const MINUTES = [0, 15, 30, 45];
const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (offset: number, now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);

/**
 * THE POLL BUILDER — the web's PollBuilder (next-app/components/PollBuilder.tsx)
 * in the composer, under the text, as on the web: its fields, rules and texts.
 * The poll is part of the post being written, so it is written where the post
 * is, with the keyboard it already has — not in a drawer over it. The draft is
 * the composer's; its ✕ ("Luk afstemning") is the web's, which asks before
 * throwing a started poll away, and "Tilføj" folds it into the poll card.
 */
export function PollBuilder({ draft, editing, onChange, onAdd, onClose, onDiscard, t }: { draft: PollDraft; editing: boolean; onChange: (d: PollDraft) => void; onAdd: () => void; onClose: () => void; onDiscard: () => void; t: Theme }) {
  const tm = useT(m);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const now = new Date();
  const dayLabel = (offset: number, inline = false) => tm.day(offset, dayOf(offset, now), inline);
  const closeLabel = (at: number) => tm.closeTime(dayLabel(dayOffsetOf(now, at), true), new Date(at));
  const set = (p: Partial<PollDraft>) => onChange({ ...draft, ...p });
  const issue = advancedIssue(draft.results, draft.closeAt, now.getTime());
  // A reason the "Tilføj" button is off is never folded away.
  const advanced = advancedOpen || issue !== null;
  const ready = canAdd(draft, now.getTime());
  const offset = draft.closeAt === null ? null : dayOffsetOf(now, draft.closeAt);
  const at = draft.closeAt === null ? null : new Date(draft.closeAt);
  const setClose = (day: number | null, hour = at?.getHours() ?? 12, minute = at?.getMinutes() ?? 0) => set({ closeAt: day === null ? null : closeAtOf(now, day, hour, minute) });

  const resultsLabel = draft.results === "always" ? null : tm.results(draft.results);
  const summary = tm.pollSummary(
    resultsLabel,
    draft.closeAt !== null ? closeLabel(draft.closeAt) : null,
    draft.results === "on_close",
  );

  const close = () => {
    // Reopened from the post's poll card: ✕ leaves the added poll as it was.
    if (editing) return onDiscard();
    if (!hasContent(draft)) return onClose();
    Alert.alert(tm.discardPollTitle, tm.discardPollBody, [
      { text: tm.keepEditing, style: "cancel" },
      { text: tm.discardPoll, style: "destructive", onPress: onDiscard },
    ]);
  };

  const add = () => {
    // The clock moved while the builder sat open: `ready` was decided at the last
    // render. Re-rendering (a no-op change) then shows why it is off.
    if (canAdd(draft, Date.now())) onAdd();
    else set({});
  };

  return (
    <View style={[styles.box, { borderColor: t.border }]}>
      <View style={styles.header}>
        <Pressable onPress={close} hitSlop={8} style={styles.headerButton} accessibilityRole="button" accessibilityLabel={tm.closePoll}>
          <Ionicons name="close" size={24} color={t.text} />
        </Pressable>
        <Text accessibilityRole="header" style={[styles.title, { color: t.text }]}>
          {tm.createPoll}
        </Text>
        <Pressable onPress={add} disabled={!ready} hitSlop={8} style={[styles.headerButton, styles.add]} accessibilityRole="button" accessibilityLabel={tm.addPoll} accessibilityState={{ disabled: !ready }}>
          <Text style={{ color: ready ? t.primary : t.subtle, fontSize: 17, fontWeight: "600" }}>{tm.add}</Text>
        </Pressable>
      </View>
      {/* Why "Tilføj" is off, where it is seen without scrolling — also when "Slå op" reopened an added poll whose close time passed. */}
      {issue && (
        <Text accessibilityRole="alert" style={[styles.footer, { color: t.danger, marginBottom: 8 }]}>
          {tm.issue(issue)}
        </Text>
      )}
      <View style={{ paddingTop: 4, paddingBottom: 8 }}>
        <Section>
          <TextInput value={draft.question} onChangeText={(question) => set({ question })} placeholder={tm.questionPlaceholder} style={[styles.input, { color: t.text }]} accessibilityLabel={tm.question} autoFocus />
        </Section>
        <Section
          footer={
            hasDuplicates(draft) ? (
              <Text accessibilityRole="alert" style={[styles.footer, { color: t.danger }]}>
                {tm.duplicateOptions}
              </Text>
            ) : undefined
          }
        >
          {draft.options.map((o, i) => (
            <View key={i} style={styles.option}>
              <View style={[styles.bullet, { borderColor: t.subtle, borderRadius: draft.multiple ? 4 : 9 }]} />
              <TextInput
                value={o}
                onChangeText={(v) => set({ options: draft.options.map((x, j) => (j === i ? v : x)) })}
                placeholder={tm.option(i + 1)}
                style={[styles.input, { flex: 1, paddingHorizontal: 0, color: t.text }]}
                accessibilityLabel={tm.option(i + 1)}
              />
              {draft.options.length > MIN_OPTIONS && (
                <Pressable onPress={() => set({ options: draft.options.filter((_, j) => j !== i) })} hitSlop={8} style={styles.headerButton} accessibilityRole="button" accessibilityLabel={tm.removeOption(i + 1)}>
                  <Ionicons name="close-circle" size={20} color={t.subtle} />
                </Pressable>
              )}
            </View>
          ))}
          {draft.options.length < MAX_OPTIONS && <ButtonRow label={tm.addOption} icon="add" onPress={() => set({ options: [...draft.options, ""] })} />}
        </Section>
        <Section>
          <SwitchRow label={tm.multipleChoice} value={draft.multiple} onChange={(multiple) => set({ multiple })} />
          <SwitchRow label={tm.anonymous} value={draft.anonymous} onChange={(anonymous) => set({ anonymous })} />
        </Section>
        <Section>
          <Pressable
            onPress={() => setAdvancedOpen(!advanced)}
            style={styles.option}
            accessibilityRole="button"
            accessibilityState={{ expanded: advanced }}
            accessibilityLabel={summary ? tm.advancedWith(summary) : tm.advanced}
          >
            <Text style={{ color: t.text, fontSize: 16, flex: 1 }} numberOfLines={2}>
              {tm.advanced}{!advanced && summary ? <Text style={{ color: t.muted }}>{` · ${summary}`}</Text> : null}
            </Text>
            <Ionicons name={advanced ? "chevron-up" : "chevron-down"} size={18} color={t.subtle} />
          </Pressable>
        </Section>
        {advanced && (
          <>
            <Section title={tm.whoSeesResults}>
              {RESULTS.map((r) => (
                <ChoiceRow key={r} label={tm.results(r)} selected={draft.results === r} onPress={() => set({ results: r })} />
              ))}
            </Section>
            <Section
              title={draft.results === "on_close" ? tm.closeThePoll : tm.closeThePollOptional}
              footer={
                <View>
                  <Text style={[styles.footer, { color: t.muted }]}>{tm.closeAtHint}</Text>
                </View>
              }
            >
              <Chips t={t} caption={tm.dayCaption} items={[{ key: "none", label: tm.noDay, selected: offset === null, onPress: () => setClose(null) }, ...Array.from({ length: DAYS }, (_, d) => ({ key: `d${d}`, label: dayLabel(d), selected: offset === d, onPress: () => setClose(d) }))]} />
              {at && offset !== null && (
                <Chips t={t} caption={tm.hourCaption} items={Array.from({ length: 24 }, (_, h) => ({ key: `h${h}`, label: pad(h), a11y: tm.hourA11y(h), selected: at.getHours() === h, onPress: () => setClose(offset, h) }))} />
              )}
              {at && offset !== null && (
                <Chips t={t} caption={tm.minuteCaption} items={MINUTES.map((min) => ({ key: `m${min}`, label: tm.minuteChip(min), a11y: tm.minuteA11y(min), selected: at.getMinutes() === min, onPress: () => setClose(offset, at.getHours(), min) }))} />
              )}
            </Section>
          </>
        )}
      </View>
    </View>
  );
}

/** A labelled strip of choices, one selected — the date/time chooser's rows. */
function Chips({ t, caption, items }: { t: Theme; caption: string; items: { key: string; label: string; a11y?: string; selected: boolean; onPress: () => void }[] }) {
  return (
    <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel={caption}>
      <Text style={[styles.caption, { color: t.muted }]}>{caption}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {items.map((c) => (
          <Pressable
            key={c.key}
            onPress={c.onPress}
            style={[styles.chip, { backgroundColor: c.selected ? t.primary : t.surface }]}
            accessibilityRole="radio"
            accessibilityLabel={c.a11y ?? c.label}
            accessibilityState={{ checked: c.selected }}
          >
            <Text style={{ color: c.selected ? t.primaryText : t.text, fontSize: 15 }}>{c.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, marginTop: 12, marginHorizontal: -8, paddingTop: 4, overflow: "hidden" },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingBottom: 8 },
  headerButton: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  add: { alignItems: "flex-end", paddingHorizontal: 8 },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600" },
  input: { fontSize: 16, minHeight: 48, paddingHorizontal: 16 },
  option: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: 16 },
  bullet: { width: 18, height: 18, borderWidth: 2 },
  footer: { fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 6 },
  chipRow: { paddingVertical: 8 },
  caption: { fontSize: 13, marginHorizontal: 16, marginBottom: 6 },
  chips: { gap: 8, paddingHorizontal: 16 },
  chip: { minHeight: 44, minWidth: 44, paddingHorizontal: 14, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
