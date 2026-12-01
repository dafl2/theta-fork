import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AccessibilityInfo, ScrollView, StyleSheet } from "react-native";

import { useApi } from "../dm/hooks";
import { useT } from "../i18n";
import common from "../i18n/messages/common";
import m from "../i18n/messages/notifications";
import settingsMessages from "../i18n/messages/settingsNotifications";
import ui from "../i18n/messages/ui";
import { patchPostEverywhere } from "../post/hooks";
import { notificationPrefsKey } from "../settings/logic";
import { Button } from "../ui/Button";
import { ButtonRow, CheckRow, Section } from "../ui/List";
import { Loader } from "../ui/Loading";
import { Sheet } from "../ui/Sheet";
import { SheetTitle } from "../ui/SheetRow";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";
import { useToast } from "../ui/Toast";
import { CATEGORY_IDS, categoryOff, categoryPartly, channelsOf, draftOf, mutePatch, offersAny, tickCategory, type MuteDraft } from "./muteOptions";
import type { Notification } from "./rows";

/**
 * "VIS MIG MINDRE SOM DETTE" (OSO-1640), the web's dialog as a drawer: a tick
 * per option, showing how it stands now, and Gem. Gem sends only the ticks
 * that moved (`mutePatch`), so taking one off turns it back on; closing
 * changes nothing. Only future notifications are affected. The type's tick
 * turns its every channel off; "Slå fra for" picks them one by one, folded
 * open from the start when only some are off.
 *
 * The menu offers it on the server's `can.muteOptions`; what there is to tick
 * is asked as the drawer opens, every time, as a setting may have changed
 * elsewhere. Should the answer offer nothing after all, the drawer says so.
 */
export function ShowLessSheet({ n, onClose, onSeeAll }: { n: Notification; onClose: () => void; onSeeAll: () => void }) {
  const tm = useT(m);
  const ts = useT(settingsMessages);
  const tc = useT(common);
  const tu = useT(ui);
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const t = useTheme();
  const query = useQuery({
    queryKey: ["notificationMuteOptions", n.id],
    queryFn: async () => (await api.muteOptions(n.id)).data,
    staleTime: 0,
    retry: 1,
  });
  // The reader's ticks once they touch one; until then, how it stands.
  const [touched, setDraft] = useState<MuteDraft | null>(null);
  const [folded, setChannelsOpen] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  // Said in the drawer: a toast would lie under it (on iPhone the drawer is the window's top layer).
  const [saveFailed, setSaveFailed] = useState(false);
  const options = query.data;
  if (!options || !offersAny(options)) {
    const line = options ? tm.nothingToOffer : query.isError ? tm.optionsLoadFailed : null;
    return (
      <Sheet open onClose={onClose}>
        <SheetTitle>{tm.showLess}</SheetTitle>
        {line ? <Text style={[styles.line, { color: t.muted }]}>{line}</Text> : <Loader fill={false} label={tm.optionsLoading} />}
        {!options && query.isError && <Button label={tc.tryAgain} variant="secondary" busy={query.isFetching} onPress={() => void query.refetch()} style={styles.save} />}
      </Sheet>
    );
  }
  const channels = channelsOf(options);
  const draft = touched ?? draftOf(options);
  // Folded open from how it stood, not the live ticks: ticking the last channel must not fold the list under the finger.
  const channelsOpen = folded ?? categoryPartly(options, draftOf(options));
  const tick = (patch: Partial<MuteDraft>) => setDraft({ ...draft, ...patch });
  const allOff = categoryOff(options, draft);

  const save = async () => {
    const body = mutePatch(options, draft);
    if (!body) return onClose();
    setSaving(true);
    setSaveFailed(false);
    try {
      const { data } = await api.updateMuteOptions(n.id, body);
      qc.setQueryData(["notificationMuteOptions", n.id], data);
      // The type's switches and the group's Lydløs live in the notification settings.
      if (body.category || body.group !== undefined) void qc.invalidateQueries({ queryKey: notificationPrefsKey });
      if (body.post !== undefined && data.post) patchPostEverywhere(qc, data.post.id, { notificationsMuted: data.post.muted });
      // The event page's own key (src/events/EventScreen.tsx `eventKey`): its "…" says whether it is muted.
      if (body.event !== undefined && data.event) void qc.invalidateQueries({ queryKey: ["event", data.event.id] });
      onClose();
      toast(tm.savedSeeAll, onSeeAll);
    } catch {
      setSaving(false);
      setSaveFailed(true);
      AccessibilityInfo.announceForAccessibility(tu.changeNotSaved);
    }
  };

  return (
    <Sheet open onClose={onClose} maxHeightRatio={0.85}>
      <ScrollView keyboardShouldPersistTaps="handled">
        <SheetTitle>{tm.showLess}</SheetTitle>
        {options.category && channels.length > 0 && (
          <Section>
            <CheckRow
              label={tm.categoryEverywhere(ts.category(CATEGORY_IDS[options.category.key]))}
              checked={allOff || (categoryPartly(options, draft) && "mixed")}
              onPress={() => setDraft(tickCategory(options, draft))}
            />
            <ButtonRow label={tm.turnOffFor} icon={channelsOpen ? "chevron-up" : "chevron-down"} expanded={channelsOpen} onPress={() => setChannelsOpen(!channelsOpen)} />
            {channelsOpen && channels.map((ch) => <CheckRow key={ch} label={ts[ch]} checked={draft[ch]} onPress={() => tick({ [ch]: !draft[ch] })} />)}
          </Section>
        )}
        <Section>
          {options.post && <CheckRow label={tm.thisPost(options.post.excerpt)} checked={draft.post} onPress={() => tick({ post: !draft.post })} />}
          {options.event && <CheckRow label={tm.theEvent(options.event.title)} checked={draft.event} onPress={() => tick({ event: !draft.event })} />}
          {options.group && <CheckRow label={tm.theGroup(options.group.name)} checked={draft.group} onPress={() => tick({ group: !draft.group })} />}
        </Section>
        {saveFailed && (
          <Text style={[styles.line, styles.failed, { color: t.danger }]}>
            {tu.changeNotSaved}
          </Text>
        )}
        <Button label={tc.save} onPress={() => void save()} busy={saving} style={styles.save} />
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  save: { marginHorizontal: 16, marginBottom: 8 },
  line: { fontSize: 15, marginHorizontal: 32, marginBottom: 24 },
  failed: { marginBottom: 12 },
});
