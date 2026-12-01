import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { serverMessage } from "../comments/hooks";
import { SwipeAction } from "../dm/ConversationListScreen";
import { useApi } from "../dm/hooks";
import { PersonRow, useRecipientSearch } from "../dm/PeoplePicker";
import { useTheme } from "../ui/theme";
import { ApiError } from "../dm/transport";
import { useShell } from "../shell/Shell";
import { useConfirm } from "../ui/confirm";
import { ButtonRow, ListScreen, Section } from "../ui/List";
import { Text, TextInput } from "../ui/Text";
import { LiveText } from "../ui/LiveText";
import { Loader } from "../ui/Loading";
import { SYSTEM_SAYS_COPIED, useToast } from "../ui/Toast";
import { useIntlTag, useT } from "../i18n";
import m from "../i18n/messages/admin";
import peopleSearch from "../i18n/messages/peopleSearch";
import common from "../i18n/messages/common";
import groupMessages from "../i18n/messages/group";
import subgroups from "../i18n/messages/subgroups";
import { share } from "../group/GroupHeader";
import type { Invite } from "./api";
import { adminKey, useAdminGroup, usePaged } from "./hooks";
import { Waiting } from "./settings/parts";
import { typedEmail } from "./logic";
import { RowAction } from "../ui/RowAction";
import { QrSheet } from "../ui/QrSheet";
import webQr from "../../../next-app/lib/i18n/messages/cQr";

const status = (e: unknown) => (e instanceof ApiError ? e.status : 0);

/**
 * INVITATIONER (next-app/app/grupper/[slug]/admin/invitationer/page.tsx):
 * invite one person — the DM picker (people you share a group with) or a
 * typed address; PICKING SENDS, as on the web —, the group's open link, and
 * the invitations still waiting.
 */
export function InvitesScreen({ slug: route }: { slug: string }) {
  const t = useTheme();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tm = useT(m);
  const tc = useT(common);
  const tg = useT(groupMessages);
  const ts = useT(subgroups);
  const { confirm } = useConfirm();
  const { dockSpace } = useShell();
  const { group, ref: slug, wait } = useAdminGroup(route, (g) => g.can.administer, tm.adminPage("invitationer"));
  const invitesKey = [...adminKey(slug), "invites"];
  const invites = usePaged(invitesKey, (cursor) => api.invites(slug, { cursor }), !!group);

  // --- Inviter en person
  const [query, setQuery] = useState("");
  // Invited by name only from a shared group: the route refuses anybody else (OSO-1576).
  const { debounced, results, isFetching, failed } = useRecipientSearch(query, undefined, false, true);
  const tp = useT(peopleSearch);
  const email = typedEmail(query);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async (to: { userId: number } | { email: string }) => {
    setSending(true);
    setSent(null);
    try {
      const invite = (await api.invite(slug, to)).data;
      const who = invite.user ? invite.user.name?.trim() || tc.unknown : (invite.email ?? "");
      // OSO-1495 (D9): the parents accepting also joins, said with the confirmation.
      const parents = (invite.alsoJoins ?? []).map((g) => g.name);
      const sentText = invite.user ? tm.invitationSentTo(who) : tm.invitationSent;
      setSent({ ok: true, text: parents.length > 0 ? `${sentText} ${ts.inviteeAlsoJoins(who, parents)}` : sentText });
      setQuery("");
      void qc.invalidateQueries({ queryKey: invitesKey });
    } catch (e) {
      setSent({ ok: false, text: serverMessage(e, tm.somethingWentWrong) });
    }
    setSending(false);
  };

  // --- Åbent invitationslink
  const linkKey = [...adminKey(slug), "link"];
  const link = useQuery({ queryKey: linkKey, queryFn: async () => (await api.inviteLink(slug)).data, enabled: !!group?.can.administer });
  const url = useQuery({
    queryKey: [...linkKey, link.data?.id],
    queryFn: async () => (await api.inviteLinkUrl(link.data!.id)).data.url,
    enabled: !!link.data,
    staleTime: Infinity,
  });
  const [linkBusy, setLinkBusy] = useState(false);
  // OSO-1543: the open link as a QR code.
  const tq = useT(webQr);
  // By the link's id: when that link goes, the sheet goes and does not reopen for the next one.
  const [qrLinkId, setQrLinkId] = useState<number | null>(null);
  const createLink = async () => {
    setLinkBusy(true);
    try {
      qc.setQueryData(linkKey, (await api.createInviteLink(slug)).data);
    } catch {
      toast(tm.couldNotCreateLink);
    }
    setLinkBusy(false);
  };
  const deleteLink = (id: number) =>
    confirm(
      tm.deleteLinkTitle,
      tm.deleteLinkBody,
      tc.delete,
      async () => {
        try {
          await api.revokeInviteLink(id);
        } catch (e) {
          toast(status(e) === 404 ? tm.linkAlreadyDeleted : tm.couldNotDeleteLink);
          if (status(e) !== 404) return;
        }
        qc.setQueryData(linkKey, null);
      },
    );

  if (!group) return <Waiting title={tm.adminPage("invitationer")} {...wait} />;
  // The field cleared (after a send): the last term's answers go with it, not 220 ms later.
  const people = debounced && query.trim() ? (results ?? []) : [];
  return (
    <ListScreen dockSpace={dockSpace}>
      <Section
        title={tm.invitePerson}
        footer={
          sent ? (
            <LiveText style={[styles.footer, { color: sent.ok ? t.green : t.danger }]}>
              {sent.text}
            </LiveText>
          ) : (
            tm.inviteHelp
          )
        }
      >
        <View style={styles.search}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={tm.namePlaceholder}
            accessibilityLabel={tm.nameLabel}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, { color: t.text }]}
          />
          {(sending || (isFetching && !!debounced)) && <ActivityIndicator />}
        </View>
        {!sending && people.map((u) => <PersonRow key={u.id} user={u} onPress={() => void send({ userId: u.id })} />)}
        {!sending && email && <ButtonRow icon="mail-outline" label={tm.sendInvitationTo(email)} onPress={() => void send({ email })} />}
        {!sending && debounced && !isFetching && people.length === 0 && !email && (
          <Text style={[styles.none, { color: t.muted }]}>{failed ? tp.failed(failed) : tm.noPeopleFound}</Text>
        )}
      </Section>

      <Section
        title={tm.openLink}
        footer={[
          tm.openLinkHelp,
          link.data ? tm.joinCount(link.data.joinCount) : "",
          // OSO-1495 (D9): the parents the link also opens.
          (link.data?.alsoJoins?.length ?? 0) > 0 ? ts.linkAlsoJoins(link.data!.alsoJoins.map((g) => g.name)) : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {link.isLoading ? (
          <Loader />
        ) : link.data ? (
          [
            <ButtonRow
              key="share"
              icon="share-outline"
              label={tm.shareLink}
              disabled={!url.data}
              onPress={() => void share(url.data!, tg.inviteTo(group?.name ?? ""))}
            />,
            <ButtonRow
              key="copy"
              icon="copy-outline"
              label={tm.copyLink}
              disabled={!url.data}
              onPress={() => void Clipboard.setStringAsync(url.data!).then(() => SYSTEM_SAYS_COPIED || toast(tm.copiedBang), () => toast(tm.couldNotCopyLink))}
            />,
            <ButtonRow key="qr" icon="qr-code-outline" label={tq.open} disabled={!url.data} onPress={() => setQrLinkId(link.data!.id)} />,
            <ButtonRow key="delete" icon="trash-outline" destructive label={tm.deleteLink} onPress={() => deleteLink(link.data!.id)} />,
          ]
        ) : (
          <ButtonRow icon="link-outline" label={tm.createLink} busy={linkBusy} onPress={() => void createLink()} />
        )}
      </Section>

      {invites.rows.length > 0 && (
        <Section title={tm.pendingInvitations} footer={tm.pendingInvitationsHelp}>
          {invites.rows.map((i) => (
            <PendingInvite key={i.id} invite={i} onGone={() => qc.invalidateQueries({ queryKey: invitesKey })} />
          ))}
        </Section>
      )}
      {invites.more && (
        <Section>
          <ButtonRow label={tc.showMoreItems} onPress={invites.more} busy={invites.query.isFetchingNextPage} />
        </Section>
      )}
      <QrSheet url={link.data && qrLinkId === link.data.id ? (url.data ?? null) : null} name={group?.name} onClose={() => setQrLinkId(null)} />
    </ListScreen>
  );
}

/** One waiting invitation: tap copies its link (minted on the spot, A9); swipe for Gensend / Slet. */
function PendingInvite({ invite: i, onGone }: { invite: Invite; onGone: () => void }) {
  const t = useTheme();
  const api = useApi();
  const toast = useToast();
  const tm = useT(m);
  const tc = useT(common);
  const intl = useIntlTag();
  const { confirm } = useConfirm();
  const swipe = useRef<SwipeableMethods>(null);
  const label = i.user ? i.user.name?.trim() || tc.unknown : (i.email ?? tm.theInvitation);
  const sentOn = new Date(i.createdAt).toLocaleDateString(intl);

  const copy = async () => {
    try {
      await Clipboard.setStringAsync((await api.inviteUrl(i.id)).data.url);
      if (!SYSTEM_SAYS_COPIED) toast(tm.copiedBang);
    } catch {
      toast(tm.couldNotFetchLink);
    }
  };
  // One resend at a time: a tap is easier to repeat than a swipe, and each one mails the invitee.
  const resending = useRef(false);
  const resend = async () => {
    swipe.current?.close();
    if (resending.current) return;
    resending.current = true;
    try {
      await api.resendInvite(i.id);
      toast(tm.invitationResent);
    } catch (e) {
      toast(status(e) === 404 ? tm.invitationNoLongerValid : status(e) === 429 ? tm.waitBeforeResend : tm.somethingWentWrong);
    } finally {
      resending.current = false;
    }
  };
  const revoke = () => {
    swipe.current?.close();
    confirm(tm.deleteInvitationTitle, tm.deleteInvitationBody(label), tc.delete, async () => {
      try {
        await api.revokeInvite(i.id);
        onGone();
      } catch (e) {
        toast(status(e) === 404 ? tm.invitationNoLongerValid : tm.couldNotDeleteInvitation);
      }
    });
  };

  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.6}
      leftThreshold={60}
      rightThreshold={60}
      renderLeftActions={(p) => <SwipeAction t={t} progress={p} side="left" tone="primary" icon="refresh-outline" label={tm.resend} onPress={resend} />}
      renderRightActions={(p) => <SwipeAction t={t} progress={p} side="right" tone="danger" icon="trash-outline" label={tc.delete} onPress={revoke} />}
    >
      <View style={[styles.invite, { backgroundColor: t.bg, paddingVertical: 0, paddingHorizontal: 0, gap: 0 }]}>
      <Pressable
        onPress={copy}
        accessibilityRole="button"
        accessibilityLabel={tm.sentA11y(label, sentOn)}
        accessibilityHint={tm.copiesInviteLink}
        accessibilityActions={[
          { name: "resend", label: tm.resend },
          { name: "delete", label: tc.delete },
        ]}
        onAccessibilityAction={(e) => (e.nativeEvent.actionName === "resend" ? void resend() : e.nativeEvent.actionName === "delete" ? revoke() : undefined)}
        style={({ pressed }) => [styles.invite, { flex: 1, paddingRight: 0, backgroundColor: pressed ? t.surface2 : t.bg }]}
      >
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: t.text, fontSize: 16 }}>
            {label}
          </Text>
          <Text style={{ color: t.muted, fontSize: 13 }}>{tm.sentOn(sentOn)}</Text>
        </View>
        <Text style={{ color: t.primary, fontSize: 15, fontWeight: "500" }}>{tm.copyLink}</Text>
      </Pressable>
      {/* The swipes' two actions in one tap each (OSO-1339, WCAG 2.5.1). */}
      <RowAction icon="refresh-outline" label={`${tm.resend}: ${label}`} onPress={() => void resend()} />
      <RowAction icon="trash-outline" label={`${tc.delete}: ${label}`} onPress={revoke} />
      </View>
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16 },
  input: { flex: 1, fontSize: 16, minHeight: 48 },
  none: { paddingHorizontal: 16, paddingVertical: 12, fontSize: 15 },
  footer: { fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 6 },
  invite: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16, paddingVertical: 8 },
});
