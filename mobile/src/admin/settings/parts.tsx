import { Stack } from "expo-router";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { serverMessage } from "../../comments/hooks";
import { SwipeAction } from "../../dm/ConversationListScreen";
import { useTheme } from "../../ui/theme";
import { useShell } from "../../shell/Shell";
import { ButtonRow, FieldRow, ListScreen, Section } from "../../ui/List";
import { Text } from "../../ui/Text";
import { useSaveHeader } from "../../ui/useSaveHeader";
import { useT } from "../../i18n";
import admin from "../../i18n/messages/admin";
import common from "../../i18n/messages/common";
import m from "../../i18n/messages/adminSettings";
import { Ionicons, ReorderIcon } from "../../ui/icons";
import { Loader } from "../../ui/Loading";
import { markTap } from "../../loadClock";
import { HeaderEnd, HeaderIconButton } from "../../ui/HeaderButtons";
import { RowAction } from "../../ui/RowAction";

/** Before the group is known: a spinner, or a failed read with "Prøv igen" (a denied one has already left). */
export function Waiting({ title, error, retry }: { title: string; error: boolean; retry: () => void }) {
  const { dockSpace } = useShell();
  const ta = useT(admin);
  const tc = useT(common);
  // The screen's wait starts here, so the list's loader after it is the same one.
  useState(() => markTap());
  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title }} />
      {error ? (
        <Section footer={ta.checkInternet}>
          <ButtonRow label={tc.tryAgain} onPress={retry} />
        </Section>
      ) : (
        <Loader />
      )}
    </ListScreen>
  );
}

type Field = { label: string; initial: string; placeholder?: string; multiline?: boolean; maxLength?: number; required?: boolean };

/**
 * FREE TEXT ON ITS OWN SCREEN (§0.3): the fields, **Gem** in the header once
 * something changed and every required field has text, "Kassér ændringer?" on
 * the way out, the server's reason under the fields when it refuses. `onSave`
 * gets the values trimmed; the screen closes when it resolves. `children` go
 * below the fields (a form's other choices).
 */
export function TextForm({ title, fields, onSave, failure, saveLabel, footer, children }: {
  title: string;
  fields: Field[];
  onSave: (values: string[]) => Promise<unknown>;
  failure: string;
  saveLabel?: string;
  footer?: string;
  children?: ReactNode;
}) {
  const { dockSpace } = useShell();
  const [values, setValues] = useState(() => fields.map((f) => f.initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(values);
  latest.current = values;

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(latest.current.map((v) => v.trim()));
      close();
    } catch (e) {
      const text = serverMessage(e, failure);
      setError(text);
      AccessibilityInfo.announceForAccessibility(text);
    } finally {
      setSaving(false);
    }
    // Not on `close`: a new function every render, and all it does is set the header's own state.
  }, [onSave, failure]); // eslint-disable-line react-hooks/exhaustive-deps

  const { close } = useSaveHeader({
    dirty: values.some((v, i) => v !== fields[i].initial),
    valid: fields.every((f, i) => !f.required || values[i].trim() !== ""),
    saving,
    onSave: save,
    label: saveLabel,
  });

  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title }} />
      <Section footer={error ?? footer}>
        {fields.map((f, i) => (
          <FieldRow
            key={f.label}
            label={f.label}
            value={values[i]}
            onChangeText={(v) => setValues((old) => old.map((x, j) => (j === i ? v : x)))}
            placeholder={f.placeholder}
            multiline={f.multiline}
            maxLength={f.maxLength}
            autoFocus={i === 0}
          />
        ))}
      </Section>
      {children}
    </ListScreen>
  );
}

/**
 * One row of an ordered list (Grupperegler, Ansøgningsspørgsmål): tap opens it,
 * while sorting too (OSO-1301), swipe left deletes, and while sorting ↑/↓ move it. VoiceOver gets
 * the same three as actions on the row.
 */
export function OrderedRow({ index, count, label, hint, editing, onOpen, onMove, onDelete, confirmDelete = false }: {
  index: number;
  count: number;
  label: string;
  hint?: string | null;
  editing: boolean;
  onOpen?: () => void;
  onMove?: (by: -1 | 1) => void;
  onDelete?: () => void;
  /**
   * The one-tap delete asks first. For a row whose `onDelete` does not ask
   * itself (a question, a card: they go by index, and a tap is easier to
   * repeat or miss than a swipe); a rule's asks on its own.
   */
  confirmDelete?: boolean;
}) {
  const t = useTheme();
  const tm = useT(m);
  const tc = useT(common);
  const swipe = useRef<SwipeableMethods>(null);
  const first = index === 0;
  const last = index === count - 1;
  const remove = () => {
    swipe.current?.close();
    onDelete?.();
  };
  const actions = [
    ...(onMove && !first ? [{ name: "up", label: tm.moveUp }] : []),
    ...(onMove && !last ? [{ name: "down", label: tm.moveDown }] : []),
    ...(onDelete ? [{ name: "delete", label: tc.delete }] : []),
  ];
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.6}
      rightThreshold={60}
      enabled={!editing && !!onDelete}
      renderRightActions={(p) => <SwipeAction t={t} progress={p} side="right" tone="danger" icon="trash-outline" label={tc.delete} onPress={remove} />}
    >
      {/* One box: the row's press, and beside it the delete (a press in a press is none). */}
      <View style={[styles.rowBox, { backgroundColor: t.bg }]}>
      <Pressable
        onPress={onOpen}
        disabled={!onOpen}
        accessibilityRole="button"
        accessibilityLabel={[label, hint].filter(Boolean).join(", ")}
        accessibilityActions={actions}
        onAccessibilityAction={(e) => {
          const name = e.nativeEvent.actionName;
          if (name === "up") onMove?.(-1);
          if (name === "down") onMove?.(1);
          if (name === "delete") onDelete?.();
        }}
        style={({ pressed }) => [styles.row, { flex: 1, backgroundColor: pressed ? t.surface2 : t.bg }]}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.label, { color: t.text }]}>{label}</Text>
          {hint ? (
            <Text numberOfLines={2} style={[styles.hint, { color: t.muted }]}>
              {hint}
            </Text>
          ) : null}
        </View>
        {editing && onMove ? (
          <>
            <MoveButton icon="arrow-up" label={tm.moveUp} disabled={first} onPress={() => onMove(-1)} />
            <MoveButton icon="arrow-down" label={tm.moveDown} disabled={last} onPress={() => onMove(1)} />
          </>
        ) : null}
        {!editing && onOpen ? <Ionicons name="chevron-forward" size={18} color={t.subtle} /> : null}
      </Pressable>
      {/* Delete in one tap (OSO-1339, WCAG 2.5.1): the swipe's action, in reach without it, in either mode. It asks as
          the swipe's does: a rule through its own confirm, an application question not at all (quick to type again). */}
      {onDelete ? <RowAction icon="trash-outline" label={`${tc.delete}: ${label}`} ask={confirmDelete ? { title: `${tc.delete} «${label}»?`, action: tc.delete } : undefined} onPress={remove} /> : null}
      </View>
    </ReanimatedSwipeable>
  );
}

function MoveButton({ icon, label, disabled, onPress }: { icon: "arrow-up" | "arrow-down"; label: string; disabled: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    // Never `disabled`: a disabled Pressable lets the touch through to the row,
    // which opens the editor mid-sort. A dead arrow takes the tap and does
    // nothing; the slop covers the row's padding and the gap between arrows.
    <Pressable
      onPress={disabled ? undefined : onPress}
      hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[styles.move, disabled && { opacity: 0.3 }]}
    >
      <Ionicons name={icon} size={20} color={t.primary} />
    </Pressable>
  );
}

/**
 * The list's sorting in the header: Mine grupper's reorder icon, then "Færdig"
 * while sorting (OSO-1471). Only when there is something to move.
 */
export function EditToggle({ editing, onToggle }: { editing: boolean; onToggle: () => void }) {
  const t = useTheme();
  const tm = useT(m);
  return (
    // A header's right end (`headerRight`), so it ends where "Gem" does.
    <HeaderEnd>
      {editing ? (
        <Pressable onPress={onToggle} hitSlop={12} accessibilityRole="button">
          <Text style={{ color: t.primary, fontSize: 17, fontWeight: "600" }}>{tm.done}</Text>
        </Pressable>
      ) : (
        <HeaderIconButton label={tm.reorder} onPress={onToggle}>
          <ReorderIcon color={t.primary} />
        </HeaderIconButton>
      )}
    </HeaderEnd>
  );
}

const styles = StyleSheet.create({
  rowBox: { flexDirection: "row", alignItems: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingHorizontal: 16, paddingVertical: 10 },
  label: { fontSize: 16, fontWeight: "400" },
  hint: { fontSize: 13, fontWeight: "400", lineHeight: 18, marginTop: 2 },
  move: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
