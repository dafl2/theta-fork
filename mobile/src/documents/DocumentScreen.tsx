import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "expo-router";
import { useLayoutEffect } from "react";
import { StyleSheet, View } from "react-native";

import { useApi } from "../dm/hooks";
import { useTheme } from "../ui/theme";
import { useShell } from "../shell/Shell";
import { ButtonRow, ListScreen, NavRow, Section } from "../ui/List";
import { Text } from "../ui/Text";
import { Arrive, LoadingScreen, useLoadGate } from "../ui/Loading";
import { LoadFailed } from "../ui/LoadFailed";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/documents";
import { ExtensionBadge } from "./DocumentBadge";
import { documentMeta, openDocument, shareDocumentLink } from "./DocumentsTab";

/**
 * A DOCUMENT'S PAGE, NATIVE (next-app/app/grupper/[slug]/dokumenter/[id]/page.tsx):
 * what a shared "Del link" opens. The file, its facts, "Åbn filen" (a fresh
 * signed URL with every read — why this page exists rather than the URL being
 * shared) and "Del link".
 */
export function DocumentScreen({ id }: { id: number }) {
  const t = useTheme();
  const api = useApi();
  const navigation = useNavigation();
  const { openPath, dockSpace } = useShell();
  const tm = useT(m);
  const locale = useLocale();
  const query = useQuery({
    queryKey: ["document", id],
    queryFn: async () => (await api.document(id)).data,
    retry: false,
  });
  const doc = query.data;
  // Nothing for a second, then the loader; the document fades in (`ui/Loading`).
  const gate = useLoadGate(!!doc || !query.isLoading);

  // The bar says which document (WCAG 2.4.6); "Dokument" only until it has loaded.
  const name = doc?.title || doc?.filename;
  useLayoutEffect(() => {
    navigation.setOptions({ title: name || tm.document });
  }, [navigation, tm, name]);

  if (!gate.show) return <LoadingScreen label={tm.loadingDocument} background={t.surface} />;
  if (!doc) {
    return (
      <LoadFailed
        error={query.error}
        onRetry={() => query.refetch()}
        failed={{ title: tm.loadFailed }}
        answers={{ 404: { title: tm.notFound, text: tm.notFoundHelp } }}
        background={t.surface}
      />
    );
  }

  return (
    <Arrive fade={gate.fade} style={{ flex: 1 }}>
      <ListScreen dockSpace={dockSpace}>
        <View style={styles.head} accessible>
          <ExtensionBadge extension={doc.extension} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text accessibilityRole="header" style={{ color: t.text, fontSize: 18, fontWeight: "600" }}>
              {doc.title}
            </Text>
            <Text style={{ color: t.muted, fontSize: 13, fontWeight: "400" }}>{documentMeta(doc, true, locale)}</Text>
            {/* The FILENAME, which the title need not be (OSO-611): what lands when it is saved. */}
            <Text selectable style={{ color: t.subtle, fontSize: 13, fontWeight: "400" }}>
              {doc.filename}
            </Text>
          </View>
        </View>
        <Section>
          <ButtonRow icon="open-outline" label={tm.openFile} onPress={() => void openDocument(doc.url)} />
          <ButtonRow icon="share-outline" label={tm.shareLink} onPress={() => void shareDocumentLink(doc.group.slug, doc.id)} />
        </Section>
        <Section>
          <NavRow icon="folder-outline" label={tm.allDocumentsIn(doc.group.name)} onPress={() => openPath(`/grupper/${encodeURIComponent(doc.group.slug)}/dokumenter`)} />
        </Section>
      </ListScreen>
    </Arrive>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "flex-start", gap: 14, marginHorizontal: 32, marginBottom: 20 },
});
