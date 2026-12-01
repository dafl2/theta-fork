import type { StyleProp, ViewStyle } from "react-native";

import { useAuthMaybe } from "../auth/AuthProvider";
import { useT } from "../i18n";
import m from "../i18n/messages/auth";
import common from "../i18n/messages/common";
import { Empty } from "./Empty";

/**
 * Offline, with nothing kept of this page (OSO-1068): said as that — not a
 * spinner that never ends, nor "kunne ikke hentes" as if something broke.
 * "Prøv igen" asks the server about the line too, so the dock's mark goes
 * with it when it is back.
 */
export function OfflineState({ onRetry, busy, style }: { onRetry: () => void; busy?: boolean; style?: StyleProp<ViewStyle> }) {
  const tm = useT(m);
  const tc = useT(common);
  const auth = useAuthMaybe();
  return (
    <Empty
      style={style}
      icon="cloud-offline-outline"
      title={tm.notSavedTitle}
      text={tm.notSavedText}
      action={{
        label: tc.tryAgain,
        busy,
        onPress: () => {
          onRetry();
          auth?.refreshMe();
        },
      }}
    />
  );
}
