import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Avatar, AvatarImage } from "../ui/Avatar";
import { useTheme } from "../ui/theme";
import { useT } from "../i18n";
import m from "../i18n/messages/events";
import { Text } from "../ui/Text";
import type { EventDoc } from "./api";

/**
 * "ARRANGERET AF" (OSO-1228), as the web's event page says it
 * (next-app/components/EventOrganizers.tsx): the group that organizes the
 * event, alone — its editors stay behind the scenes — or else its creator and
 * its co-editors. Each is a face and a name that opens their page. An older
 * server sends neither `hostGroup` nor `editors`: the creator alone, as before.
 */
export function EventOrganizers({ event, onOpenPath }: { event: EventDoc; onOpenPath: (path: string) => void }) {
  const t = useTheme();
  const tm = useT(m);
  const host = event.hostGroup;
  const people = host ? [] : [...(event.createdBy ? [event.createdBy] : []), ...(event.editors ?? [])];
  if (!host && people.length === 0) return null;

  // "Arrangeret af" is read first, then each organizer as a link of its own.
  const chip = (key: string | number, path: string, face: ReactNode, name: string | null) => (
    <Pressable key={key} onPress={() => onOpenPath(path)} accessibilityRole="link" style={styles.chip}>
      {face}
      <Text style={{ color: t.text, fontSize: 15, fontWeight: "500" }}>{name}</Text>
    </Pressable>
  );

  return (
    <View style={styles.box}>
      <Text style={{ color: t.subtle, fontSize: 12, fontWeight: "400" }}>{tm.organizedBy}</Text>
      <View style={styles.row}>
        {host
          ? chip(host.id, `/grupper/${encodeURIComponent(host.slug)}`, <AvatarImage url={host.imageUrl} size={36} />, host.name)
          : people.map((p) => chip(p.id, `/profil/${p.id}`, <Avatar user={p} size={36} />, p.name))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 8, gap: 2 },
  row: { flexDirection: "row", flexWrap: "wrap", columnGap: 16 },
  chip: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
});
