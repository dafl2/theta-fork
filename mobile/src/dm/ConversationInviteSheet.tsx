import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";

import { share } from "../group/share";
import { useT } from "../i18n";
import admin from "../i18n/messages/admin";
import common from "../i18n/messages/common";
import m from "../i18n/messages/dm";
import webQr from "../../../next-app/lib/i18n/messages/cQr";
import { useConfirm } from "../ui/confirm";
import { ButtonRow, Section } from "../ui/List";
import { Loader } from "../ui/Loading";
import { QrSheet } from "../ui/QrSheet";
import { Sheet } from "../ui/Sheet";
import { SheetTitle } from "../ui/SheetRow";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";
import { SYSTEM_SAYS_COPIED, useToast } from "../ui/Toast";
import { useApi } from "./hooks";

const linkKey = (id: number) => ["dm", "invite-link", id] as const;

/**
 * "INVITER MED LINK" (OSO-1713): a group conversation's one invite link, for
 * whoever `can.inviteLink`. Del, Kopiér and QR-kode, as a group's open link
 * (src/group/invite.tsx), and "Lav nyt link", which stops the old one.
 *
 * OPENING IT MAKES THE LINK when the conversation has none: the drawer is
 * for inviting, and there is nothing to choose before a link exists. The URL
 * is minted on demand; no read holds it.
 */
export function ConversationInviteSheet({ id, name, open, onClose }: { id: number; name: string | null; open: boolean; onClose: () => void }) {
  const t = useTheme();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tm = useT(m);
  const ta = useT(admin);
  const tc = useT(common);
  const tq = useT(webQr);
  const { confirm } = useConfirm();
  // One drawer at a time (ui/Sheet): QR-kode closes this one and opens its own.
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [renewing, setRenewing] = useState(false);
  const link = useQuery({
    queryKey: linkKey(id),
    queryFn: async () => (await api.conversationInviteLink(id)).data ?? (await api.createConversationInviteLink(id)).data,
    enabled: open,
  });
  const url = useQuery({
    queryKey: [...linkKey(id), link.data?.id],
    queryFn: async () => (await api.conversationInviteLinkUrl(id)).data.url,
    enabled: open && !!link.data,
    staleTime: Infinity,
  });
  const failed = link.isError || url.isError;

  const copy = () =>
    void Clipboard.setStringAsync(url.data!).then(
      () => SYSTEM_SAYS_COPIED || toast(ta.copiedBang),
      () => toast(ta.couldNotCopyLink),
    );
  const renew = () =>
    confirm(tm.newLinkTitle, tm.newLinkBody, tm.newLink, async () => {
      setRenewing(true);
      try {
        // Its id is new, so the URL is asked for again.
        qc.setQueryData(linkKey(id), (await api.createConversationInviteLink(id, true)).data);
      } catch {
        toast(ta.couldNotCreateLink);
      }
      setRenewing(false);
    });

  return (
    <>
      <Sheet open={open} onClose={onClose} maxHeightRatio={0.85}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <SheetTitle>{tm.inviteWithLink}</SheetTitle>
          {failed ? (
            <Section footer={tm.inviteLinkFailed}>
              <ButtonRow label={tc.tryAgain} busy={link.isFetching || url.isFetching} onPress={() => void (link.isError ? link.refetch() : url.refetch())} />
            </Section>
          ) : !url.data || link.isFetching ? (
            // Also while the link is read again on every opening: what was shown last may have been replaced since.
            <Loader />
          ) : (
            <>
              <Text selectable style={[styles.url, { color: t.text, backgroundColor: t.surface }]}>
                {url.data}
              </Text>
              <Section footer={[tm.inviteLinkHelp, link.data?.joinCount ? tm.inviteJoinCount(link.data.joinCount) : ""].filter(Boolean).join(" ")}>
                <ButtonRow icon="share-outline" label={ta.shareLink} onPress={() => void share(url.data!, tm.inviteShareTitle(name))} />
                <ButtonRow icon="copy-outline" label={ta.copyLink} onPress={copy} />
                <ButtonRow
                  icon="qr-code-outline"
                  label={tq.open}
                  onPress={() => {
                    onClose();
                    setQrUrl(url.data!);
                  }}
                />
              </Section>
              <Section>
                <ButtonRow icon="refresh-outline" label={tm.newLink} busy={renewing} onPress={renew} />
              </Section>
            </>
          )}
        </ScrollView>
      </Sheet>
      <QrSheet url={qrUrl} name={name} onClose={() => setQrUrl(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  url: { marginHorizontal: 16, marginBottom: 4, padding: 12, borderRadius: 10, overflow: "hidden", fontSize: 14 },
});
