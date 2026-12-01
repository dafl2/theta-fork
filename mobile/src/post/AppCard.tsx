import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native";

import { Button } from "../ui/Button";
import { Chip } from "../ui/Chip";
import { serverMessage } from "../comments/hooks";
import { useApi } from "../dm/hooks";
import type { Theme } from "../ui/theme";
import { ApiError } from "../dm/transport";
import { useT } from "../i18n";
import m from "../i18n/messages/connectedApps";
import { useConfirm } from "../ui/confirm";
import { Ionicons } from "../ui/icons";
import { Text } from "../ui/Text";
import { newerCard, pressOutcome, TONE, VARIANT, type PressResult } from "./appCard";
import { openLink } from "./blocks";
import { patchPostEverywhere } from "./hooks";
import { CHROME_SCALE } from "./Media";
import type { CardPost } from "./types";
import { AppLogo } from "./ViaAppChip";
import { NOTICE_MS } from "../../../next-app/lib/notice";

type AppCardData = NonNullable<CardPost["appCard"]>;
type Action = AppCardData["actions"][number];
type Toast = { kind: "success" | "error"; text: string };

/**
 * A CONNECTED APP'S CARD under a post (OSO-1192), the web's
 * components/interop/AppCard.tsx drawn natively: the app's logo and name, a
 * title, subtitle and badge, the facts in two columns, a short body, up to
 * three buttons and a link into the app, all in the app's own pieces, so an
 * app cannot restyle a group's feed.
 *
 * The buttons are the ones the server says this reader may press. A press
 * asks the app through Theta (`POST /posts/{id}/card/actions/{actionId}`),
 * after the action's `confirm` question when it has one; while it waits the
 * button spins and the others hold still. The app's answer replaces the card
 * (here and in every cached copy, so a recycled feed cell draws it too) and
 * its message shows under the card for 6 s. A refusal, or no answer, leaves
 * the card as it was, with the reason.
 */
export function AppCard({ card: serverCard, postId, t, onOpenPath }: { card: AppCardData; postId: number; t: Theme; onOpenPath: (path: string) => void }) {
  const tm = useT(m);
  const api = useApi();
  const qc = useQueryClient();
  const { confirm } = useConfirm();
  const [local, setLocal] = useState<AppCardData | null>(null);
  // The newer of the two: the answer to a press, until the feed brings a later one.
  const card = newerCard(local, serverCard);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    AccessibilityInfo.announceForAccessibility(toast.text);
    const timer = setTimeout(() => setToast(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const press = async (action: Action) => {
    setPendingId(action.id);
    let result: PressResult;
    try {
      const { data } = await api.pressCardAction(postId, action.id);
      setLocal(data.appCard);
      patchPostEverywhere(qc, postId, (row) => (row.appCard ? { appCard: newerCard(data.appCard, row.appCard as AppCardData) } : {}));
      result = { ok: true, message: data.message };
    } catch (e) {
      result = e instanceof ApiError ? { ok: false, status: e.status, message: serverMessage(e, "") } : { ok: false, status: 0 };
    } finally {
      setPendingId(null);
    }
    setToast(pressOutcome(result, tm, card.app.name));
  };

  const run = (action: Action) => {
    if (pendingId) return;
    setToast(null);
    if (action.confirm) confirm(action.confirm, "", action.label, () => void press(action), action.style === "danger");
    else void press(action);
  };

  const hasFooter = card.actions.length > 0 || card.link != null;

  return (
    <View style={[styles.box, { borderColor: t.border, backgroundColor: t.surface }]} accessibilityLabel={tm.cardLabel(card.app.name)} testID="app-card">
      <View style={styles.top}>
        <View style={styles.headRow}>
          <View style={styles.app}>
            <AppLogo name={card.app.name} logoUrl={card.app.logoUrl} size={16} t={t} />
            <Text style={[styles.appName, { color: t.muted }]} numberOfLines={1} maxFontSizeMultiplier={CHROME_SCALE}>
              {card.app.name}
            </Text>
          </View>
          {card.badge && <Chip label={card.badge.text} tone={TONE[card.badge.tone]} />}
        </View>
        <Text style={[styles.title, { color: t.text }]} accessibilityRole="header">
          {card.title}
        </Text>
        {!!card.subtitle && <Text style={[styles.subtitle, { color: t.muted }]}>{card.subtitle}</Text>}

        {card.fields.length > 0 && (
          <View style={styles.fields}>
            {card.fields.map((field, i) => (
              <View key={`${field.label}-${i}`} style={styles.field} accessible accessibilityLabel={`${field.label}: ${field.value}`}>
                <Text style={[styles.fieldLabel, { color: t.muted }]}>{field.label}</Text>
                <Text style={[styles.fieldValue, { color: t.text }]}>{field.value}</Text>
              </View>
            ))}
          </View>
        )}

        {!!card.body && <Text style={[styles.body, { color: t.muted }]}>{card.body}</Text>}
      </View>

      {toast && (
        <View
          style={[styles.toast, { backgroundColor: toast.kind === "error" ? t.dangerBg : t.greenBg }]}
          accessibilityRole={toast.kind === "error" ? "alert" : "text"}
          accessibilityLiveRegion="polite"
        >
          <Text style={[styles.toastText, { color: toast.kind === "error" ? t.danger : t.green }]}>{toast.text}</Text>
          <Pressable onPress={() => setToast(null)} hitSlop={12} accessibilityRole="button" accessibilityLabel={tm.dismiss}>
            <Ionicons name="close" size={16} color={toast.kind === "error" ? t.danger : t.green} />
          </Pressable>
        </View>
      )}

      {hasFooter && (
        <View style={[styles.footer, { borderTopColor: t.border, backgroundColor: t.card }]}>
          {card.actions.map((action) => (
            <Button
              key={action.id}
              label={action.label}
              variant={VARIANT[action.style]}
              busy={pendingId === action.id}
              disabled={pendingId != null}
              accessibilityLabel={pendingId === action.id ? `${action.label}, ${tm.sending}` : action.label}
              onPress={() => run(action)}
            />
          ))}
          {card.link && (
            <Pressable onPress={() => openLink(card.link!.url, onOpenPath)} hitSlop={8} style={styles.link} accessibilityRole="link">
              <Text style={[styles.linkText, { color: t.primary }]}>{card.link.label}</Text>
              <Ionicons name="open-outline" size={14} color={t.primary} />
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: "hidden" },
  top: { paddingHorizontal: 14, paddingTop: 12, paddingBottom: 14 },
  headRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  app: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  appName: { fontSize: 11, fontWeight: "500", textTransform: "uppercase", letterSpacing: 0.5, flexShrink: 1 },
  title: { marginTop: 6, fontSize: 15, fontWeight: "600", lineHeight: 20 },
  subtitle: { marginTop: 2, fontSize: 14 },
  fields: { marginTop: 12, flexDirection: "row", flexWrap: "wrap", rowGap: 10 },
  field: { width: "50%", paddingRight: 16 },
  fieldLabel: { fontSize: 12 },
  fieldValue: { fontSize: 14, fontWeight: "500" },
  body: { marginTop: 12, fontSize: 14, lineHeight: 21 },
  toast: { marginHorizontal: 14, marginBottom: 12, flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  toastText: { flex: 1, fontSize: 14 },
  footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
  link: { marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 },
  linkText: { fontSize: 14, fontWeight: "500" },
});
