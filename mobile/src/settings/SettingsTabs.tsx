import { useRouter } from "expo-router";
import { createContext, useContext } from "react";
import { View } from "react-native";

import { useTheme } from "../ui/theme";
import { useT } from "../i18n";
import m from "../i18n/messages/settings";
import { stackHref } from "../shell/routes";
import { StackTabContext } from "../shell/WebScreen";
import { TabRow, type RowMemory } from "../ui/TabRow";
import { EDGE } from "../ui/layout";

export type SettingsTabKey = "konto" | "notifikationer" | "udseende" | "privatliv" | "verificering";
const KEYS: SettingsTabKey[] = ["konto", "notifikationer", "udseende", "privatliv", "verificering"];

/**
 * Inside SettingsHost: the row is drawn ONCE, by the host, above its kept pages —
 * as the web's phone has one row and changes only the page under it — and a
 * page's own row draws nothing. A copy per page, handed over on every switch,
 * was where the row jumped and slid twice (Thea's screen recording,
 * 2026-10-07).
 */
export const SettingsHosted = createContext(false);

/** Set by SettingsHost: a tab switch then happens in place — no navigation, no lag. */
export const SettingsSwitch = createContext<((key: SettingsTabKey) => void) | null>(null);


// One row is mounted per page; the next one starts where this one was and slides on.
const memory: RowMemory = { scroll: 0, bar: null };

/**
 * THE SETTINGS' TABS — the web's phone Indstillinger (SettingsSidebar as a
 * tab row): Konto, Notifikationer, Udseende, Privatliv, Verificering. A tab
 * REPLACES the page, so back leaves the settings from wherever in them you are.
 */
export function SettingsTabs({ active, inHost = false }: { active: SettingsTabKey; inHost?: boolean }) {
  const hosted = useContext(SettingsHosted);
  const t = useTheme();
  const tm = useT(m);
  const router = useRouter();
  const stack = useContext(StackTabContext);
  const switchTo = useContext(SettingsSwitch);
  const label: Record<SettingsTabKey, string> = {
    konto: tm.account,
    notifikationer: tm.notifications,
    udseende: tm.appearance,
    privatliv: tm.privacy,
    verificering: tm.verification,
  };
  if (hosted && !inHost) return null;
  return (
    // Above the host's pages: at the page's EDGE, as its cards, and the
    // page's own top padding below it.
    <View style={{ paddingHorizontal: EDGE, paddingTop: inHost ? 16 : 4, marginBottom: inHost ? 0 : 12, backgroundColor: t.ground }}>
      <TabRow
        tabs={KEYS.map((key) => ({ key, label: label[key] }))}
        active={active}
        ground={t.ground}
        memory={{ current: memory }}
        followsPages
        // `fane`: a switch between tabs, drawn in place — not a new page sliding in.
        onPick={(key) => {
          if (key === active) return;
          if (switchTo) switchTo(key);
          else router.replace(stackHref(stack, `/indstillinger/${key}?fane=1`) as never);
        }}
      />
    </View>
  );
}
