import { QueryClientProvider } from "@tanstack/react-query";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router/react-navigation";
import { useEffect, useMemo, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { persistQueryCache, queryClient, restoreQueryCache } from "../cache";
import { createApi } from "../dm/api";
import { ApiContext } from "../dm/hooks";
import { useTheme } from "../ui/theme";
import type { Transport } from "../dm/transport";
import { interFamily } from "../ui/Text";
import { useLook } from "../settings/appearance";
import { ToastProvider } from "../ui/Toast";
import { ActionSheetProvider } from "../ui/ActionSheet";

/** Data (the API over a transport, the query cache) and the navigation theme. */
export function Providers({ transport, userId, children }: { transport: Transport; userId: number | null; children: ReactNode }) {
  // The cold start's cached feed (src/cache.ts), if it is this user's: synchronous, so it is in the first frame.
  restoreQueryCache(userId);
  useEffect(() => persistQueryCache(userId), [userId]);
  const scheme = useColorScheme();
  const t = useTheme();
  const { bold } = useLook();
  const api = useMemo(() => createApi(transport), [transport]);
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  const theme = useMemo(
    () => ({
      ...base,
      colors: { ...base.colors, primary: t.primary, background: t.bg, card: t.bg, text: t.text, border: t.border },
      // Headers, back titles, tab labels: the app's Inter (src/ui/Text.tsx), Ekstra tydelig tekst included.
      fonts: {
        regular: { fontFamily: interFamily("400", bold), fontWeight: "normal" as const },
        medium: { fontFamily: interFamily("500", bold), fontWeight: "normal" as const },
        bold: { fontFamily: interFamily("600", bold), fontWeight: "normal" as const },
        heavy: { fontFamily: interFamily("700", bold), fontWeight: "normal" as const },
      },
    }),
    [base, t, bold],
  );
  return (
    <QueryClientProvider client={queryClient}>
      <ApiContext.Provider value={api}>
        <ThemeProvider value={theme}>
          <ToastProvider>
            <ActionSheetProvider>{children}</ActionSheetProvider>
          </ToastProvider>
        </ThemeProvider>
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}
