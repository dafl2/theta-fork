import * as Haptics from "../ui/haptics";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Avatar } from "../ui/Avatar";
import { useApi } from "../dm/hooks";
import { ApiError } from "../dm/transport";
import { timeAgo } from "../dm/format";
import { useTheme } from "../ui/theme";
import { Button } from "../ui/Button";
import { useRefresh } from "../group/ui";
import { useShell } from "../shell/Shell";
import { useConfirm } from "../ui/confirm";
import { ButtonRow, ListScreen, NavRow, Section } from "../ui/List";
import { Text } from "../ui/Text";
import { useToast } from "../ui/Toast";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/admin";
import common from "../i18n/messages/common";
import type { Membership } from "./api";
import { spokenAgo } from "./logic";
import { adminKey, noRetryOnRefusal, useAdminGroup, useAdminPush, useAfterAction, usePaged } from "./hooks";
import { QueueState } from "./ui";
import { Waiting } from "./settings/parts";

/**
 * ANMODNINGER — the web's Medlemsanmodninger (next-app/app/grupper/[slug]/
 * admin/anmodninger/page.tsx, components/AdminQueue.tsx). Every button is the
 * row's own `can` (D11). Udeluk asks first and a failure says so (spec §3 #54:
 * the web does neither).
 */
export function RequestsScreen({ slug: route }: { slug: string }) {
  const api = useApi();
  const { dockSpace } = useShell();
  const t = useT(m);
  const tc = useT(common);
  const { group, ref: slug, wait } = useAdminGroup(route, (g) => g.can.moderate, t.adminPage("anmodninger"));
  const list = usePaged(
    [...adminKey(slug), "requests"],
    (cursor) => api.adminMembers(slug, { status: "pending", cursor }),
    !!group,
  );
  const refreshControl = useRefresh(list.query.refetch);
  if (!group) return <Waiting title={t.adminPage("anmodninger")} {...wait} />;
  return (
    <ListScreen dockSpace={dockSpace} refreshControl={refreshControl}>
      {list.rows.length === 0 ? (
        <QueueState
          loading={list.waiting}
          failed={list.query.isError}
          failedText={t.requestsLoadFailed}
          empty={t.noPendingRequests}
          onRetry={() => void list.query.refetch()}
        />
      ) : (
        <>
          <ApproveAll slug={slug} userIds={list.rows.filter((r) => r.can.approve).map((r) => r.user.id)} />
          <Section>
            {list.rows.map((r) => (
              <Request key={r.user.id} slug={slug} member={r} />
            ))}
          </Section>
        </>
      )}
      {list.more && (
        <Section>
          <ButtonRow label={tc.showMoreItems} onPress={list.more} busy={list.query.isFetchingNextPage} />
        </Section>
      )}
    </ListScreen>
  );
}

/**
 * "GODKEND ALLE" OVER THE QUEUE (OSO-1476; the web's `ApproveAll`,
 * components/AdminQueue.tsx). One row, and pressing it asks right there
 * ("Godkend 13 anmodninger?"), not in an alert. Then each row's own approve,
 * one after another: the same route, the same per-row `can.approve`, the same
 * notification to the applicant. Only the rows read so far, and only those
 * the viewer may approve, are counted and sent. Shown from two up.
 */
function ApproveAll({ slug, userIds }: { slug: string; userIds: number[] }) {
  const api = useApi();
  const t = useTheme();
  const tm = useT(m);
  const toast = useToast();
  const after = useAfterAction(slug);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const count = userIds.length;
  if (count < 2) return null;

  const run = async () => {
    setBusy(true);
    let approved = 0;
    let failed = 0;
    for (const userId of userIds) {
      try {
        await api.approve(slug, userId);
        approved += 1;
      } catch (e) {
        // Answered by somebody else meanwhile, or withdrawn: not a failure.
        if (!(e instanceof ApiError && (e.status === 404 || e.status === 409))) failed += 1;
      }
    }
    if (approved > 0) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await after();
    setBusy(false);
    setAsking(false);
    toast(failed > 0 ? tm.approveAllFailed(failed) : approved > 0 ? tm.approvedAll(approved) : tm.alreadyAnswered);
  };

  return (
    <Section>
      {asking ? (
        <View style={styles.item}>
          <Text accessibilityLiveRegion="polite" style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>
            {tm.approveAllAsk(count)}
          </Text>
          <View style={styles.buttons}>
            <Button label={tm.approveAllYes(count)} busy={busy} onPress={() => void run()} />
            <Button variant="secondary" label={tm.approveAllNo} disabled={busy} onPress={() => setAsking(false)} />
          </View>
        </View>
      ) : (
        <ButtonRow label={tm.approveAll} icon="checkmark-done" onPress={() => setAsking(true)} />
      )}
    </Section>
  );
}

/** How many requests the Medlemmer tab shows before it sends you here. */
const SHOWN = 3;

/**
 * THE QUEUE, ON THE MEDLEMMER TAB (OSO-1252; the web's
 * `PendingRequestsSection`, components/AdminQueue.tsx). An admin missed two
 * requests in a few days: they waited two taps deep, under Admin. The first
 * few are here, above the members, as the rows below; the rest are a row
 * away. The tab draws this only for someone `pendingCounts` counts requests
 * for, so nobody else asks for a queue that would refuse them (D7). The count
 * comes with the group, so the heading and room for the rows are drawn at
 * once and the members below do not jump when the rows come.
 */
export function PendingRequests({ slug, count }: { slug: string; count: number }) {
  const api = useApi();
  const t = useTheme();
  const tm = useT(m);
  const push = useAdminPush(slug);
  const query = useQuery({
    // Under `adminKey`, so an answer here or in Anmodninger re-reads it
    // (`useAfterAction`), and so does a pull on the tab (`pendingRequestsKey`).
    queryKey: pendingRequestsKey(slug),
    // One more than are shown: enough to know whether "Se alle" is owed.
    queryFn: async () => (await api.adminMembers(slug, { status: "pending", limit: SHOWN + 1 })).data ?? [],
    retry: noRetryOnRefusal,
  });
  const rows = query.data ?? [];
  // Nothing waiting after all: no section, not even "Ingen ventende anmodninger".
  if (!query.isPending && rows.length === 0) return null;
  return (
    <View style={styles.onTab}>
      <Section title={tm.requestsHeading(count)}>
        {query.isPending
          ? Array.from({ length: Math.min(count, SHOWN) }, (_, i) => (
              <View key={i} style={styles.item} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <View style={styles.who}>
                  {/* `cardBorder`, not `surface`: in dark mode that is the card's own colour. */}
                  <View style={[styles.placeholderAvatar, { backgroundColor: t.cardBorder }]} />
                  <View style={[styles.placeholderLine, { backgroundColor: t.cardBorder }]} />
                </View>
                <View style={[styles.placeholderButtons, { backgroundColor: t.cardBorder }]} />
              </View>
            ))
          : rows.slice(0, SHOWN).map((r) => <Request key={r.user.id} slug={slug} member={r} />)}
        {rows.length > SHOWN && <NavRow label={tm.seeAllRequests} onPress={() => push("anmodninger")} />}
      </Section>
    </View>
  );
}

/** The Medlemmer tab's first few requests, for its pull-to-refresh to re-read. */
export const pendingRequestsKey = (slug: string) => [...adminKey(slug), "requests", "first"] as const;

function Request({ slug, member: r }: { slug: string; member: Membership }) {
  const t = useTheme();
  const tm = useT(m);
  const tc = useT(common);
  const locale = useLocale();
  const { confirm } = useConfirm();
  const api = useApi();
  const toast = useToast();
  const { openPath } = useShell();
  const after = useAfterAction(slug);
  const [busy, setBusy] = useState<"approve" | "reject" | "ban" | null>(null);
  const name = r.user.name ?? tc.unknown;

  const run = async (what: "approve" | "reject" | "ban", write: () => Promise<unknown>, failed: string, gone?: string) => {
    setBusy(what);
    try {
      await write();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      await after();
    } catch (e) {
      // No longer pending is a 404 (answered by somebody else, or withdrawn):
      // "Prøv igen" would not help. The list is re-read so the row goes.
      const answered = !!gone && e instanceof ApiError && (e.status === 404 || e.status === 409);
      toast(answered ? gone : failed);
      if (answered) await after();
    }
    setBusy(null);
  };
  const answers = Object.entries(r.applicationAnswers ?? {});

  return (
    <View style={styles.item}>
      <Pressable
        onPress={() => openPath(`/profil/${r.user.id}`)}
        accessibilityRole="link"
        accessibilityLabel={tm.requestedA11y(name, spokenAgo(r.createdAt, Date.now(), tm))}
        style={styles.who}
      >
        <Avatar user={r.user} size={44} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>{name}</Text>
          <Text style={{ color: t.muted, fontSize: 13 }}>{tm.requested(timeAgo(r.createdAt, locale))}</Text>
        </View>
      </Pressable>
      {/* Only an admin is sent these; the server decides (SG1). */}
      {answers.length > 0 && (
        <View style={[styles.answers, { backgroundColor: t.surface }]}>
          {answers.map(([q, a]) => (
            <View key={q}>
              <Text style={{ color: t.muted, fontSize: 13, fontWeight: "500" }}>{q}</Text>
              <Text style={{ color: t.text, fontSize: 15, marginTop: 2 }}>{a}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={styles.buttons}>
        {r.can.approve && (
          <Button
            label={tm.approve}
            accessibilityLabel={tm.approveName(name)}
            busy={busy === "approve"}
            disabled={!!busy}
            onPress={() => run("approve", () => api.approve(slug, r.user.id), tm.approveFailed, tm.alreadyAnswered)}
          />
        )}
        {r.can.reject && (
          <Button variant="secondary"
            label={tm.reject}
            accessibilityLabel={tm.rejectName(name)}
            busy={busy === "reject"}
            disabled={!!busy}
            onPress={() => run("reject", () => api.reject(slug, r.user.id), tm.rejectFailed, tm.alreadyAnswered)}
          />
        )}
        {/* Udeluk is not a third button beside the two everyday ones: a "…"
            whose alert names the consequence and is the confirm (spec §2.7). */}
        {r.can.ban && (
          <Button variant="secondary"
            label="…"
            accessibilityLabel={tm.moreActionsFor(name)}
            busy={busy === "ban"}
            disabled={!!busy}
            onPress={() =>
              confirm(tm.banTitle(name), tm.banBody(name), tm.ban, () => void run("ban", () => api.ban(slug, r.user.id, m.da.banReason, null), tm.banFailed))
            }
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  item: { padding: 16, gap: 12 },
  who: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  answers: { borderRadius: 10, padding: 12, gap: 8 },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  // Clear of the tab strip above it, as the search field is.
  onTab: { marginTop: 16 },
  placeholderAvatar: { width: 44, height: 44, borderRadius: 22 },
  placeholderLine: { height: 16, width: 140, borderRadius: 4 },
  placeholderButtons: { height: 44, width: 180, borderRadius: 10 },
});
