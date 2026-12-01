import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { SwipeAction } from "../dm/ConversationListScreen";
import { useApi } from "../dm/hooks";
import { useTheme } from "../ui/theme";
import { useShell } from "../shell/Shell";
import { ButtonRow, ListScreen, Section } from "../ui/List";
import { Text, TextInput } from "../ui/Text";
import { LiveText } from "../ui/LiveText";
import { useToast } from "../ui/Toast";
import { useT } from "../i18n";
import m from "../i18n/messages/admin";
import common from "../i18n/messages/common";
import type { BannedWord } from "./api";
import { adminKey, useAdminGroup, usePaged } from "./hooks";
import { QueueState, failText } from "./ui";
import { Waiting } from "./settings/parts";
import { RowAction } from "../ui/RowAction";

/**
 * ORDLISTE — the web's WordlistManager (next-app/components/WordlistManager.tsx,
 * on the moderation page) as a pushed list: a field to add a word, a swipe to
 * remove one. A native-only route: the web has no page of its own for it.
 */
export function WordlistScreen({ slug: route }: { slug: string }) {
  const t = useTheme();
  const api = useApi();
  const qc = useQueryClient();
  const { dockSpace } = useShell();
  const tm = useT(m);
  const tc = useT(common);
  const { group, ref: slug, wait } = useAdminGroup(route, (g) => g.can.moderate, tm.wordlist);
  const key = [...adminKey(slug), "words"];
  const list = usePaged(key, (cursor) => api.bannedWords(slug, { cursor }), !!group);
  const [word, setWord] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    const w = word.trim();
    if (!w || adding) return;
    setAdding(true);
    setError(null);
    try {
      await api.addBannedWord(slug, w);
      setWord("");
      await qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      setError(failText(e, tm.addWordFailed, tm.wordAlreadyListed));
    }
    setAdding(false);
  };

  if (!group) return <Waiting title={tm.wordlist} {...wait} />;
  return (
    <ListScreen dockSpace={dockSpace}>
      <Section
        footer={
          error ? (
            <LiveText style={[styles.error, { color: t.danger }]}>
              {error}
            </LiveText>
          ) : (
            tm.wordlistHelp
          )
        }
      >
        <View style={styles.add}>
          <TextInput
            value={word}
            onChangeText={setWord}
            onSubmitEditing={add}
            placeholder={tm.addWordPlaceholder}
            accessibilityLabel={tm.addWord}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            style={[styles.input, { color: t.text }]}
          />
          <Pressable onPress={add} disabled={!word.trim() || adding} accessibilityRole="button" hitSlop={8} style={styles.addButton}>
            {adding ? <ActivityIndicator /> : <Text style={{ color: word.trim() ? t.primary : t.subtle, fontSize: 16, fontWeight: "600" }}>{tm.add}</Text>}
          </Pressable>
        </View>
      </Section>
      {list.rows.length === 0 ? (
        <QueueState
          loading={list.waiting}
          failed={list.query.isError}
          failedText={tm.wordlistLoadFailed}
          empty={tm.wordlistEmpty}
          onRetry={() => void list.query.refetch()}
        />
      ) : (
        <Section>
          {list.rows.map((w) => (
            <WordRow key={w.id} slug={slug} word={w} onRemoved={() => qc.invalidateQueries({ queryKey: key })} />
          ))}
        </Section>
      )}
      {list.more && (
        <Section>
          <ButtonRow label={tc.showMoreItems} onPress={list.more} busy={list.query.isFetchingNextPage} />
        </Section>
      )}
    </ListScreen>
  );
}

function WordRow({ slug, word: w, onRemoved }: { slug: string; word: BannedWord; onRemoved: () => void }) {
  const t = useTheme();
  const api = useApi();
  const toast = useToast();
  const tm = useT(m);
  const tc = useT(common);
  const swipe = useRef<SwipeableMethods>(null);
  const [gone, setGone] = useState(false);
  const remove = async () => {
    swipe.current?.close();
    setGone(true);
    try {
      await api.removeBannedWord(slug, w.id);
      onRemoved();
    } catch {
      setGone(false);
      toast(tm.removeWordFailed);
    }
  };
  if (gone) return null;
  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.6}
      rightThreshold={60}
      renderRightActions={w.can.delete ? (p) => <SwipeAction t={t} progress={p} side="right" tone="danger" icon="trash-outline" label={tm.remove} onPress={remove} /> : undefined}
    >
      <View style={[styles.row, { backgroundColor: t.bg, flexDirection: "row", alignItems: "center" }]}>
        <View
          style={{ flex: 1 }}
          accessible
          accessibilityLabel={w.word}
          accessibilityActions={w.can.delete ? [{ name: "delete", label: tc.remove(w.word) }] : []}
          onAccessibilityAction={(e) => e.nativeEvent.actionName === "delete" && void remove()}
        >
          <Text style={{ color: t.text, fontSize: 16 }}>{w.word}</Text>
        </View>
        {w.can.delete && <RowAction icon="trash-outline" label={tc.remove(w.word)} ask={{ title: `${tc.remove(`«${w.word}»`)}?`, action: tm.remove }} onPress={() => void remove()} />}
      </View>
    </ReanimatedSwipeable>
  );
}

const styles = StyleSheet.create({
  add: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 12 },
  input: { flex: 1, fontSize: 16, minHeight: 48 },
  addButton: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  error: { fontSize: 13, marginHorizontal: 16, marginTop: 6 },
  row: { minHeight: 48, paddingHorizontal: 16, justifyContent: "center" },
});
