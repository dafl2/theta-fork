import { StyleSheet, View, type ColorValue, type StyleProp, type ViewStyle } from "react-native";

import { useOffline } from "../auth/AuthProvider";
import { ApiError } from "../dm/transport";
import { useT } from "../i18n";
import common from "../i18n/messages/common";
import { Empty } from "./Empty";
import type { Ionicons } from "./icons";
import { OfflineState } from "./OfflineState";

/** "Findes ikke" for an address that cannot be one (`/profil/abc`): the answer the server would give, without asking. */
export const NOT_FOUND = new ApiError(404, null);

type Say = { title: string; text?: string; icon?: keyof typeof Ionicons.glyphMap };
type Answer = Say & { action?: { label: string; onPress: () => void } };

/**
 * A page or list with nothing to show because asking for it went wrong: one
 * look on every screen. A status in `answers` is the server's answer — "findes
 * ikke" (404) is one — and offers no "Prøv igen", which would only get the same
 * answer again. No answer from the server while offline is OfflineState; any
 * other is failed, with "Prøv igen" (`busy` while it asks).
 * `background`: the whole page, the state centred on it. `style`: where the
 * screen's empty list sits, so the two line up.
 */
export function LoadFailed({
  error,
  onRetry,
  busy,
  failed,
  answers = {},
  background,
  style,
}: {
  error: unknown;
  onRetry: () => void;
  busy?: boolean;
  failed: Say;
  answers?: Partial<Record<number, Answer>>;
  background?: ColorValue;
  style?: StyleProp<ViewStyle>;
}) {
  const tc = useT(common);
  const offline = useOffline();
  const server = error instanceof ApiError;
  const answer = server ? answers[error.status] : undefined;
  const state = answer ? (
    <Empty heading style={style} icon={answer.icon ?? "search-outline"} title={answer.title} text={answer.text} action={answer.action} />
  ) : offline && !server ? (
    <OfflineState onRetry={onRetry} busy={busy} style={style} />
  ) : (
    <Empty
      style={style}
      icon={failed.icon ?? "cloud-offline-outline"}
      title={failed.title}
      text={failed.text}
      action={{ label: tc.tryAgain, onPress: onRetry, busy }}
    />
  );
  return background === undefined ? state : <View style={[styles.page, { backgroundColor: background }]}>{state}</View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: "center" },
});
