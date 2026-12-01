import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, View } from "react-native";

import { serverMessage } from "../comments/hooks";
import { gateBlocks } from "../verification/gate";
import { useApi } from "../dm/hooks";
import { Sheet } from "../ui/Sheet";
import { useTheme } from "../ui/theme";
import { Button } from "../ui/Button";
import { ApiError } from "../dm/transport";
import { share } from "../group/GroupHeader";
import type { Group } from "../groups/api";
import { useMyGroups } from "../groups/hooks";
import { useIntlTag, useT } from "../i18n";
import common from "../i18n/messages/common";
import groupMessages from "../i18n/messages/group";
import m from "../i18n/messages/invites";
import { useShell } from "../shell/Shell";
import { useConfirm } from "../ui/confirm";
import { ButtonRow, CheckRow, FieldRow, ListScreen, Section, SwitchRow, ValueRow } from "../ui/List";
import { SheetRow, SheetRows } from "../ui/SheetRow";
import { Text } from "../ui/Text";
import { Loader } from "../ui/Loading";
import { useToast } from "../ui/Toast";
import type { MyInviteLink } from "./api";
import { myInviteLinksKey, useNewInviteLink, useSetInviteLinkNotify } from "./hooks";
import { Ionicons } from "../ui/icons";
import { EDGE } from "../ui/layout";
import { useSettingsPush } from "../settings/hooks";
import { QrSheet } from "../ui/QrSheet";
import webQr from "../../../next-app/lib/i18n/messages/cQr";

/** The server's own bounds on a new link (`POST /me/invite-links`). */
const MAX_GROUPS = 20;
const MAX_LABEL = 80;

/**
 * INVITER TIL THETA (OSO-975, spec 2026-10-09 §3.7) — the web's own page at
 * the same path came later (OSO-1015). My live links, newest first, each
 * with what it recommends and how many came through it; tapping one offers
 * Del (minted on the spot) and Deaktivér. "Nyt link" is a page of its own.
 */
export function InviteLinksScreen() {
  const t = useTheme();
  const tm = useT(m);
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const intl = useIntlTag();
  const { confirm } = useConfirm();
  const { me, dockSpace } = useShell();
  // "Kan invitere" switched off (OSO-454's kill switch): the links are dead, so
  // nothing to make or share — but the list stays, and so does Deaktivér.
  const canInvite = !!me?.can.invite;
  const navigation = useNavigation();
  const push = useSettingsPush();
  const setNotify = useSetInviteLinkNotify();
  const links = useQuery({ queryKey: myInviteLinksKey, queryFn: async () => (await api.myInviteLinks()).data });
  // The link whose Del / Deaktivér sheet is open.
  const [picked, setPicked] = useState<MyInviteLink | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: tm.title });
  }, [navigation, tm]);

  const shareLink = async (id: number) => {
    try {
      await share((await api.myInviteLinkUrl(id)).data.url, tm.shareTitle);
    } catch (e) {
      toast(serverMessage(e, tm.couldNotFetch));
    }
  };
  // OSO-1543: a link as a QR code, minted on the spot like Del.
  const tq = useT(webQr);
  const [qr, setQr] = useState<{ url: string; name: string | null } | null>(null);
  // The link a code was last asked for. Anything the member does meanwhile
  // (opens a row again) clears it, so a slow answer does not open a sheet over
  // what they have moved on to.
  const qrWanted = useRef<number | null>(null);
  const showQr = async (l: MyInviteLink) => {
    qrWanted.current = l.id;
    try {
      const { url } = (await api.myInviteLinkUrl(l.id)).data;
      if (qrWanted.current !== l.id) return;
      qrWanted.current = null;
      setQr({ url, name: l.label });
    } catch (e) {
      if (qrWanted.current === l.id) toast(serverMessage(e, tm.couldNotFetch));
    }
  };
  const pick = (l: MyInviteLink) => {
    qrWanted.current = null;
    setPicked(l);
  };
  const deactivate = (id: number) =>
    confirm(tm.deactivateTitle, tm.deactivateBody, tm.deactivate, async () => {
      try {
        await api.deactivateMyInviteLink(id);
      } catch (e) {
        // 404: already deactivated (from another phone, say) — the row goes all the same.
        if (!(e instanceof ApiError && e.status === 404)) return toast(tm.couldNotDeactivate);
      }
      qc.setQueryData<MyInviteLink[]>(myInviteLinksKey, (rows) => rows?.filter((r) => r.id !== id));
      // Said out loud too: a row that just vanishes is nothing to a screen reader.
      toast(tm.deactivated);
    });
  const fromSheet = (then: () => void) => {
    setPicked(null);
    then();
  };

  return (
    <ListScreen dockSpace={dockSpace}>
      {/* The footer is the one sentence that says what a link does — all there is before the first one. */}
      {canInvite && (
        <Section footer={tm.intro}>
          <ButtonRow icon="add-circle-outline" label={tm.newLink} onPress={() => !gateBlocks() && push("/inviter-nyt")} />
        </Section>
      )}

      {links.isPending ? (
        <Loader />
      ) : links.isLoadingError ? (
        <Section footer={tm.couldNotLoad} />
      ) : (
        <Section title={links.data.length > 0 ? tm.myLinks : undefined}>
          {links.data.map((l) => {
            const groups = l.groups.map((g) => g.name).join(", ");
            const title = l.label ?? (groups || tm.noGroups);
            const counts = `${tm.signups(l.signupCount)} · ${tm.createdOn(new Date(l.createdAt).toLocaleDateString(intl))}`;
            return (
              <View key={l.id}>
                <Pressable
                  onPress={() => pick(l)}
                  accessibilityRole="button"
                  accessibilityLabel={[title, l.label ? groups : "", counts].filter(Boolean).join(", ")}
                  accessibilityHint={tm.linkHint}
                  accessibilityActions={[...(canInvite ? [{ name: "share", label: tm.share }, { name: "qr", label: tq.open }] : []), { name: "deactivate", label: tm.deactivate }]}
                  onAccessibilityAction={(e) => (e.nativeEvent.actionName === "share" ? void shareLink(l.id) : e.nativeEvent.actionName === "qr" ? void showQr(l) : deactivate(l.id))}
                  style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surface2 }]}
                >
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={2} style={{ color: t.text, fontSize: 16 }}>
                      {title}
                    </Text>
                    {l.label && groups ? (
                      <Text numberOfLines={2} style={{ color: t.muted, fontSize: 13 }}>
                        {groups}
                      </Text>
                    ) : null}
                    <Text style={{ color: t.muted, fontSize: 13 }}>{counts}</Text>
                  </View>
                  <Ionicons name="ellipsis-horizontal" size={20} color={t.subtle} />
                </Pressable>
                <SwitchRow label={tm.notifySignups} hint={tm.notifySignupsHint} accessibilityLabel={`${tm.notifySignups} · ${title}`} value={l.notifySignups} onChange={(next) => setNotify(l.id, next)} failure={tm.couldNotSaveNotify} />
              </View>
            );
          })}
        </Section>
      )}

      <Sheet open={!!picked} onClose={() => setPicked(null)}>
        {picked && (
          <SheetRows>
            {canInvite && <SheetRow icon="share-outline" label={tm.share} onPress={() => fromSheet(() => void shareLink(picked.id))} />}
            {canInvite && <SheetRow icon="qr-code-outline" label={tq.open} onPress={() => fromSheet(() => void showQr(picked))} />}
            <SheetRow destructive icon="close-circle-outline" label={tm.deactivate} onPress={() => fromSheet(() => deactivate(picked.id))} />
          </SheetRows>
        )}
      </Sheet>

      <QrSheet url={qr?.url ?? null} name={qr?.name} onClose={() => setQr(null)} />
    </ListScreen>
  );
}

/**
 * NYT LINK, a task page over the list (OSO-1311): an optional name and any of
 * my groups — Skjult ones too (spec §3.2) — to recommend. The groups are
 * fixed once it is made, and the page says so. Made, it goes straight on to
 * the share sheet from here, then back to the list.
 */
export function NewInviteLinkScreen() {
  const { me } = useShell();
  const tm = useT(m);
  const tc = useT(common);
  const tg = useT(groupMessages);
  const toast = useToast();
  const navigation = useNavigation();
  const groups = useMyGroups();
  const newLink = useNewInviteLink();
  // Whether the page is still up when an answer comes back.
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const [label, setLabel] = useState("");
  // `?grupper=4,7`: the groups the link recommends from the start (a group's "Inviter med gruppen", the web's phone page).
  const { grupper } = useLocalSearchParams<{ grupper?: string }>();
  const [ids, setIds] = useState<Group["id"][]>(() => (grupper ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0) as Group["id"][]);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);

  // Reached by a link (the web's phone page) without the right to invite: nothing to make here.
  const mayInvite = !me || !!me.can.invite;
  useEffect(() => {
    if (!mayInvite) navigation.goBack();
  }, [mayInvite, navigation]);
  useLayoutEffect(() => {
    navigation.setOptions({ title: tm.newLink });
  }, [navigation, tm]);

  const make = async () => {
    setBusy(true);
    try {
      const { url } = await newLink(ids, label.trim() || undefined, notify);
      // Left meanwhile: it is in the list, but no share sheet nobody asked for any more.
      if (!alive.current) return toast(tm.made);
      // No URL: the link was made but not minted; the list has it, and Del there mints again.
      if (url) await share(url, tm.shareTitle);
      else toast(tm.madeShareFromList);
      navigation.goBack();
    } catch (e) {
      // Not once the page is gone.
      if (alive.current) Alert.alert(tm.couldNotCreate, serverMessage(e, tc.tryAgainDot));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <ListScreen>
      <Section>
        <FieldRow label={tm.label} value={label} onChangeText={setLabel} maxLength={MAX_LABEL} placeholder={tm.labelPlaceholder} />
      </Section>
      <Section title={tm.recommend} footer={tm.groupsFixed}>
        {groups.isPending && <Loader fill={false} />}
        {groups.isLoadingError && <ValueRow label={tm.groupsFailed} />}
        {groups.isLoadingError && <ButtonRow label={tc.tryAgain} onPress={() => void groups.refetch()} />}
        {(groups.data ?? []).map((g) => {
          const checked = ids.includes(g.id);
          // A members-only sub-group (`audience` is null on a top-level one):
          // the newcomer could never join it, so the server refuses it
          // (OSO-1492). Shown, muted, with why.
          const membersOnly = g.audience === "members_only";
          const off = membersOnly || (!checked && ids.length >= MAX_GROUPS);
          return (
            <CheckRow
              key={g.id}
              label={g.name}
              hint={membersOnly ? tm.membersOnly : tg.privacy(g.privacyLevel)}
              checked={checked}
              disabled={off}
              onPress={() => setIds(checked ? ids.filter((id) => id !== g.id) : [...ids, g.id])}
            />
          );
        })}
      </Section>
      <Section>
        <SwitchRow label={tm.notifySignups} hint={tm.notifySignupsHint} value={notify} onChange={setNotify} />
      </Section>
      <Button label={tm.create} onPress={() => void make()} busy={busy} style={styles.create} />
    </ListScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 10 },
  create: { marginHorizontal: EDGE },
});
