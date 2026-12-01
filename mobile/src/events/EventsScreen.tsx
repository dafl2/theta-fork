import { useNavigation } from "expo-router";
import { useLayoutEffect, useState } from "react";

import { Segmented } from "../ui/Segmented";
import { useShell } from "../shell/Shell";
import { HeaderIconButton } from "../ui/HeaderButtons";
import { HeaderSpace } from "../ui/HidingHeader";
import { TabPage } from "../ui/PageHeader";
import { useT } from "../i18n";
import m from "../i18n/messages/events";
import { EventList } from "./EventList";

const WHOSE = ["all", "mine"] as const;

/**
 * The Begivenheder tab's root (the web's /begivenheder): Alle / Mine over
 * Kommende / Tidligere. Alle is everything the reader may see, their groups'
 * events and the public ones; Mine the ones they answered Deltager or
 * Interesseret to, or made (the web side menu's "next events", as a page).
 * It opens on Alle every time (OSO-1214, Niels 2026-10-27: Mine alone hid the
 * events you had not answered yet), and the toggle replaced the compass that
 * pushed a separate Alle begivenheder screen. + top right is the web's
 * "Opret begivenhed", native since OSO-1268 (src/events/EventForm.tsx).
 */
export function EventsScreen() {
  const navigation = useNavigation();
  const { openPath } = useShell();
  const tm = useT(m);
  const [whose, setWhose] = useState<(typeof WHOSE)[number]>("all");

  // The tab's own page title, the web's (PageHeader) — no system header.
  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false });
  }, [navigation]);

  return (
    <TabPage title={tm.events} actions={<HeaderIconButton icon="add" size={28} label={tm.createEvent} onPress={() => openPath("/begivenheder/opret")} />}>
      {({ onScroll, ref }) => (
        <EventList
          attending={whose === "mine"}
          header={
            <>
              <HeaderSpace />
              <Segmented options={WHOSE.map((key) => ({ key, label: tm.whose(key) }))} value={whose} onChange={setWhose} accessibilityLabel={tm.showWhose} fill />
            </>
          }
          onScroll={onScroll}
          listRef={ref}
          empty={whose === "all" ? { upcoming: tm.noUpcoming, past: tm.noPast } : {}}
        />
      )}
    </TabPage>
  );
}
