import { useNavigation, useRoute } from "expo-router";
import { StackActions } from "expo-router/react-navigation";
import { useContext, useRef } from "react";
import { View } from "react-native";

import { useTheme } from "../ui/theme";
import { useT } from "../i18n";
import admin from "../i18n/messages/admin";
import { useShell } from "../shell/Shell";
import { WebPage } from "../shell/WebPage";
import { LoadingScreen } from "../ui/Loading";
import { StackTabContext } from "../shell/WebScreen";
import type { TabWebViewHandle } from "../TabWebView";
import { useAdminGroup } from "./hooks";
import type { AdminPageKey } from "./logic";
import { Waiting } from "./settings/parts";

/**
 * STATISTIK, MASSEPOST AND BOT: the web's pages, pushed from the admin
 * overview like every other admin page, under the app's own header and its
 * "‹". The page is told it is embedded, so it draws neither its own way back
 * nor its own admin menu.
 */
export function AdminWebPage({ slug: route, page }: { slug: string; page: AdminPageKey }) {
  const t = useTheme();
  const ta = useT(admin);
  const shell = useShell();
  const stack = useContext(StackTabContext);
  const { key } = useRoute();
  const navigation = useNavigation();
  const web = useRef<TabWebViewHandle>(null);
  // The web page holds the finer rules (Massepost is for a parent group's senders); it answers for itself.
  const { group, ref: slug, wait } = useAdminGroup(route, (g) => g.can.moderate, ta.adminPage(page));
  if (!group) return <Waiting title={ta.adminPage(page)} {...wait} />;
  const path = `/grupper/${encodeURIComponent(slug)}/admin/${page}`;
  return (
    <View style={{ flex: 1, backgroundColor: t.ground }}>
      <WebPage
        ref={web}
        initialPath={path}
        dockSpace={shell.dockSpace}
        pushed
        embedded
        placeholder={<LoadingScreen />}
        historyGestures={false}
        onMessage={(msg) =>
          shell.onWebMessage({ id: key, tab: stack, start: path, view: web.current, pop: () => navigation.dispatch({ ...StackActions.pop(), source: key }) }, msg)
        }
      />
    </View>
  );
}
