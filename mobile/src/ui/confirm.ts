import { Alert, Platform } from "react-native";

import { useT } from "../i18n";
import common from "../i18n/messages/common";

/** The two system alerts below, in the reader's language. */
export function useConfirm() {
  const tc = useT(common);
  return {
    /**
     * A destructive action's "Are you sure?" — the system alert; on the web preview it just goes ahead.
     * `destructive: false` draws the action as an ordinary button (a connected app's plain confirm).
     * `onCancel`: Annullér, or the alert dismissed some other way.
     */
    confirm(title: string, message: string, action: string, onConfirm: () => void, destructive = true, onCancel?: () => void) {
      if (Platform.OS === "web") {
        onConfirm();
        return;
      }
      Alert.alert(
        title,
        message,
        [
          { text: tc.cancel, style: "cancel", onPress: onCancel },
          { text: action, style: destructive ? "destructive" : "default", onPress: onConfirm },
        ],
        { onDismiss: onCancel },
      );
    },
    /**
     * A question with two ways forward and Annullér (OSO-1563's "Tilføj alligevel" /
     * "Opret ny gruppechat i stedet") — the system alert, whose three buttons are
     * also Android's most. The first choice is the one meant by default: the web
     * preview, which has no alert, takes it.
     */
    choose(title: string, message: string, choices: [{ text: string; onPress: () => void }, { text: string; onPress: () => void }]) {
      if (Platform.OS === "web") {
        choices[0].onPress();
        return;
      }
      Alert.alert(title, message, [{ text: tc.cancel, style: "cancel" }, ...choices]);
    },
    /** A write that did not go through, said once: nothing was changed, try again. */
    sayFailed(title: string) {
      Alert.alert(title, tc.checkConnection);
    },
  };
}
