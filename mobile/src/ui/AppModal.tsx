import { Modal, type ModalProps } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import { useScreenInsets } from "../shell/sides";

import { useCoversIntro } from "./FeedbackBulb";

/**
 * React Native's Modal, which also hides Giv feedback's intro while it is
 * open (FeedbackBulb). It turns with the phone, as the app does (WCAG 1.3.4):
 * on iOS a Modal without `supportedOrientations` forces portrait. Inside, the
 * insets are the whole screen's (`useScreenInsets`): a Modal covers the
 * screen, past the app's side padding. Measured in the Modal's own window,
 * Android said 0 for the side its buttons are on, and the lightbox's › and
 * share button sat under them.
 */
const BOTH: ModalProps["supportedOrientations"] = ["portrait", "landscape"];
export function AppModal(props: ModalProps) {
  useCoversIntro(props.visible ?? true);
  const insets = useScreenInsets();
  return (
    <Modal supportedOrientations={BOTH} {...props}>
      <SafeAreaInsetsContext.Provider value={insets}>{props.children}</SafeAreaInsetsContext.Provider>
    </Modal>
  );
}
