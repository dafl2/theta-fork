import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { StyleSheet, View } from "react-native";

import { lookupLocation, locationLabel } from "../../../next-app/lib/locations";
import { useTheme } from "../ui/theme";
import { formatDistance } from "../geo/distance";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/groups";
import { LoadFailed } from "../ui/LoadFailed";
import { Loader } from "../ui/Loading";
import { Text } from "../ui/Text";
import type { Group } from "./api";
import type { useNearGroups } from "./hooks";
import { useOffline } from "../auth/AuthProvider";
import profileMessages from "../i18n/messages/profile";
import { useUpdateMe } from "../profile/hooks";
import { useLocationPicker } from "../profile/LocationScreen";
import { useShell } from "../shell/Shell";
import { useToast } from "../ui/Toast";
import { ButtonRow, Section } from "../ui/List";
import { OfflineState } from "../ui/OfflineState";

/**
 * "Nærmest" in Udforsk grupper (the web's NearestList, OSO-1344): two
 * sections, the groups near you and the groups in your area, from the profile
 * area, shown as approximate. THETA NEVER ASKS WHERE THE DEVICE IS: asking felt
 * creepy for a small gain, and it needs no location permission. With no area:
 * a prompt and the area picker. The search filters both sections.
 */
export function NearestList({ q, query, renderGroup }: { q: string; query: ReturnType<typeof useNearGroups>; renderGroup: (g: Group) => ReactNode }) {
  const t = useTheme();
  const tm = useT(m);
  const locale = useLocale();
  const offline = useOffline();
  const qc = useQueryClient();
  const toast = useToast();
  const tp = useT(profileMessages);
  const updateMe = useUpdateMe(useShell().me?.id ?? 0);
  const pickLocation = useLocationPicker();
  // Without a position the area is all there is to go on: pick it here, saved to the profile.
  const pickArea = () =>
    pickLocation(null, (token) => {
      if (!token) return;
      updateMe({ baseLocation: token }).then(
        () => void qc.invalidateQueries({ queryKey: ["groups"] }),
        () => toast(tp.saveFailed),
      );
    });
  const data = query.data;
  if (!data) {
    if (offline) return <OfflineState onRetry={() => query.refetch()} />;
    return query.error ? (
      <LoadFailed error={query.error} onRetry={() => query.refetch()} failed={{ title: tm.nearFailed }} style={styles.center} />
    ) : (
      <Loader label={tm.loading} />
    );
  }
  const needle = q.trim().toLowerCase();
  const matches = (name: string) => name.toLowerCase().includes(needle);
  const near = data.near.filter(({ group }) => matches(group.name));
  const inArea = data.inYourArea.filter((g) => matches(g.name));
  const approximate = data.origin?.approximate ?? false;
  return (
    <View style={styles.wrap}>
      {(approximate || !data.origin) && (
        <Text style={{ color: t.muted, fontSize: 14 }}>{data.origin ? tm.nearApproximate : tm.nearAreaPrompt}</Text>
      )}
      {!data.origin && <Section><ButtonRow label={tm.nearAreaPick} icon="location-outline" onPress={pickArea} /></Section>}
      {near.length > 0 && (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.heading, { color: t.text }]}>{tm.nearYou}</Text>
          {near.map(({ group, distanceM }) => (
            <View key={group.id}>
              {renderGroup(group)}
              <Text style={[styles.note, { color: t.subtle }]}>{formatDistance(distanceM, approximate, locale)}</Text>
            </View>
          ))}
        </View>
      )}
      {inArea.length > 0 && (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.heading, { color: t.text }]}>{tm.inYourArea}</Text>
          {inArea.map((group) => {
            const area = lookupLocation(group.baseLocation);
            return (
              <View key={group.id}>
                {renderGroup(group)}
                {area && <Text style={[styles.note, { color: t.subtle }]}>{locationLabel(area, locale)}</Text>}
              </View>
            );
          })}
        </View>
      )}
      {data.origin && near.length === 0 && inArea.length === 0 && <Text style={[styles.empty, { color: t.subtle }]}>{tm.noneFound}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 20 },
  section: { gap: 12 },
  heading: { fontSize: 16, fontWeight: "600" },
  note: { fontSize: 12, marginTop: 4, paddingHorizontal: 4 },
  center: { alignItems: "center", gap: 12, paddingTop: 48 },
  empty: { fontSize: 14, textAlign: "center", paddingTop: 48 },
});
