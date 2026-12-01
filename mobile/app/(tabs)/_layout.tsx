import { Tabs } from "expo-router/js-tabs";

import { DockBar } from "../../src/shell/DockBar";

/**
 * The tabs, with the dock as the tab bar. A tab screen stays
 * mounted once visited, so every tab keeps its stack and scroll position.
 * Beskeder is its own stack (beskeder/_layout.tsx); the other four are one
 * stack each, from (feed,grupper,begivenheder,notifikationer,profil)/_layout.tsx.
 */
export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <DockBar {...props} />} screenOptions={{ headerShown: false, lazy: true }}>
      <Tabs.Screen name="(feed)" />
      <Tabs.Screen name="(grupper)" />
      <Tabs.Screen name="(begivenheder)" />
      <Tabs.Screen name="beskeder" />
      <Tabs.Screen name="(notifikationer)" />
      <Tabs.Screen name="(profil)" />
    </Tabs>
  );
}
