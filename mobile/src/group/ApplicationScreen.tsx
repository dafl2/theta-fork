import { useNavigation } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { serverMessage } from "../comments/hooks";
import { useApi } from "../dm/hooks";
import { useT } from "../i18n";
import common from "../i18n/messages/common";
import m from "../i18n/messages/group";
import type { Group } from "../post/types";
import { Button } from "../ui/Button";
import { ListScreen } from "../ui/List";
import { LoadingScreen } from "../ui/Loading";
import { Text } from "../ui/Text";
import { LoadFailed } from "../ui/LoadFailed";
import { TextField } from "../ui/TextField";
import { useTheme } from "../ui/theme";
import { useGroup, useMembershipRefresh } from "./hooks";
import { deferHeldSheet, keepHeldFor, refusalCode } from "../verification/gate";

/**
 * "Ansøg om medlemskab", a task page over the group (OSO-1311; the web's
 * ApplicationModal): the group's questions for an applicant, every one to be
 * answered before it sends. `route` is the slug (or id) the group page was
 * opened with, whose document is already read.
 */
export function ApplicationScreen({ slug: route }: { slug: string }) {
  const tc = useT(common);
  const query = useGroup(route);
  const group = query.data;
  if (group) return <Application group={group} routeRef={route} />;
  // Opened cold, offline, or the group gone: say so, with a way to try again.
  return query.isError ? <LoadFailed error={query.error} onRetry={() => query.refetch()} failed={{ title: tc.pageFailed }} /> : <LoadingScreen />;
}

function Application({ group, routeRef }: { group: Group; routeRef: string }) {
  const t = useTheme();
  const tm = useT(m);
  const tc = useT(common);
  const api = useApi();
  const navigation = useNavigation();
  const refresh = useMembershipRefresh(group.slug, routeRef);
  const questions = group.applicationQuestions;
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const complete = questions.every((q) => answers[q]?.trim());
  // Left while the request was on its way: it still lands, but there is no page to close.
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  useLayoutEffect(() => {
    navigation.setOptions({ title: tm.applyTitle });
  }, [navigation, tm]);

  // The page closes on a header that already says "Anmodning sendt"; a
  // failure stays here with what was written.
  const send = async () => {
    setBusy(true);
    // A kept join closes this page: the sheet comes up on the group's own, not over this one as it leaves.
    deferHeldSheet(true);
    try {
      await api.joinGroup(group.slug, answers);
      await refresh();
      if (alive.current) navigation.goBack();
    } catch (e) {
      // Kept, answers and all, until the person is verified (OSO-1577): the sheet says so, over the header.
      const refused = refusalCode(e);
      // The plain refusal: the sheet is up over the form, which keeps what was written.
      if (refused && refused !== "joinHeld") return;
      if (refused) {
        // Back to the group, whose header opens the sheet once it is in front again (`takeHeldFor`). Left this
        // page already: no sheet over wherever the reader went; the group's header still says it is waiting.
        if (alive.current) {
          keepHeldFor(group.id, group.name);
          navigation.goBack();
        }
        return;
      }
      // Not over a page the reader has gone on to.
      if (alive.current) Alert.alert(group.privacyLevel !== "public_group" ? tm.requestFailed : tm.joinFailed, serverMessage(e, tc.tryAgainDot));
    } finally {
      deferHeldSheet(false);
      if (alive.current) setBusy(false);
    }
  };

  return (
    <ListScreen contentContainerStyle={styles.page}>
      <Text style={{ color: t.muted, fontSize: 15 }}>{tm.applyIntro}</Text>
      {questions.map((q) => (
        <View key={q} style={{ gap: 6 }}>
          <Text style={{ color: t.text, fontSize: 15, fontWeight: "500" }}>{q}</Text>
          <TextField
            value={answers[q] ?? ""}
            onChangeText={(v) => setAnswers((a) => ({ ...a, [q]: v }))}
            multiline
            accessibilityLabel={tm.answerTo(q)}
          />
        </View>
      ))}
      <Button label={busy ? tc.sendingDots : tm.sendApplication} onPress={() => void send()} busy={busy} disabled={!complete} style={styles.commit} />
    </ListScreen>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: 20, gap: 14 },
  commit: { marginTop: 4 },
});
