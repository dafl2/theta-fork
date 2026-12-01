import { StyleSheet } from "react-native";

import { useT } from "../i18n";
import common from "../i18n/messages/common";
import { Segmented } from "./Segmented";

/**
 * ALLE / ULÆSTE (OSO-1280, OSO-1339) — the web's UnreadSwitch
 * (components/UnreadSwitch.tsx): Beskeder's and Notifikationer's one switch,
 * on its own line at the top of the list, and always there — over the loader
 * too — so the list never moves down when something turns unread. The same
 * room above and below it on both pages: under Beskeder's tucked search it
 * is that far below the title, and Notifikationer's has no search to tuck.
 * `label` names it for a screen reader ("Vis samtaler", "Vis notifikationer").
 */
export function UnreadSwitch({ unreadOnly, onChange, label }: { unreadOnly: boolean; onChange: (unreadOnly: boolean) => void; label: string }) {
  const tc = useT(common);
  return (
    <Segmented
      options={[
        { key: "all", label: tc.showAll },
        { key: "unread", label: tc.showUnread },
      ]}
      value={unreadOnly ? "unread" : "all"}
      onChange={(k) => onChange(k === "unread")}
      accessibilityLabel={label}
      style={styles.at}
    />
  );
}

const styles = StyleSheet.create({
  at: { marginTop: 4, marginBottom: 10 },
});
