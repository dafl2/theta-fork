import { NotificationsScreen } from "../../../src/notifications/NotificationsScreen";

/**
 * The Notifikationer tab's root: NATIVE since OSO-803 (it was a kept-alive
 * WebView, `<WebTab tab="notifikationer" />`). Screens it opens push on this
 * tab's stack as before; so do tapped push notifications (Shell.tsx).
 */
export default function Screen() {
  return <NotificationsScreen />;
}
