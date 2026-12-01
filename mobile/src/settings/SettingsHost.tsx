import { useRef, useState, type ComponentType } from "react";

import { AccountScreen } from "./AccountScreens";
import { AppearanceScreen } from "./AppearanceScreen";
import { NotificationSettingsScreen } from "./NotificationSettings";
import { PrivacyScreen } from "./PrivacyScreen";
import { View } from "react-native";

import { useTheme } from "../ui/theme";
import { SettingsHosted, SettingsSwitch, SettingsTabs, type SettingsTabKey } from "./SettingsTabs";
import { KeptPages, visit } from "../ui/KeptPages";
import { VerificationScreen } from "./VerificationScreen";

const SCREENS: Record<SettingsTabKey, ComponentType> = {
  konto: AccountScreen,
  notifikationer: NotificationSettingsScreen,
  udseende: AppearanceScreen,
  privatliv: PrivacyScreen,
  verificering: VerificationScreen,
};

/**
 * INDSTILLINGER AS ONE SCREEN: a tab in the row swaps the page in place, as
 * the web's tabs do — no navigation between them, so no lag and no page
 * sliding in. Each settings address (/indstillinger/udseende, …) opens this
 * on its tab. A page once visited is kept (KeptPages): a switch back shows
 * it as it was, without building it again.
 */
export function SettingsHost({ initial }: { initial: SettingsTabKey }) {
  const [tab, setTab] = useState(initial);
  const visited = visit(useRef(new Set<SettingsTabKey>()).current, tab);
  const t = useTheme();
  return (
    <SettingsSwitch.Provider value={setTab}>
      <View style={{ flex: 1, backgroundColor: t.ground }}>
        {/* The one row, above the pages: only the page under it changes. */}
        <SettingsTabs active={tab} inHost />
        <SettingsHosted.Provider value>
        <KeptPages
          active={tab}
          visited={visited}
          render={(key) => {
            const Screen = SCREENS[key];
            return <Screen />;
          }}
        />
        </SettingsHosted.Provider>
      </View>
    </SettingsSwitch.Provider>
  );
}
