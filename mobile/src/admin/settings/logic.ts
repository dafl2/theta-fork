/**
 * The group settings' pure parts — the web's labels and warnings, the
 * hidden-tabs toggle, a list move — kept free of React Native so
 * scripts/check-admin-settings.cjs can run them. A sub-group has no privacy
 * floor since OSO-1452 (D7).
 */

export type PrivacyLevel = "public_group" | "private_group" | "secret_group";
export type HiddenTab = "begivenheder" | "medlemmer" | "medier" | "dokumenter" | "undergrupper";

/**
 * next-app/app/grupper/[slug]/admin/indstillinger/page.tsx's names. The third
 * is "Skjult" everywhere since OSO-932, in both clients.
 */
export const PRIVACY_LEVELS: { value: PrivacyLevel; label: string }[] = [
  { value: "public_group", label: "Offentlig" },
  { value: "private_group", label: "Privat" },
  { value: "secret_group", label: "Skjult" },
];

export const PRIVACY_WARNINGS: Record<PrivacyLevel, string> = {
  public_group: "Gruppen bliver offentlig. Alle kan nu se og deltage i gruppen uden godkendelse.",
  private_group: "Gruppen bliver privat. Nye medlemmer kræver godkendelse, men gruppen er stadig synlig i gruppelisten.",
  secret_group: "Gruppen bliver skjult. Den vises ikke i søgning og forslag. Kun dem med linket kan finde den.",
};

/** next-app/app/grupper/[slug]/admin/faner/page.tsx's five, in its order. */
export const TOGGLEABLE_TABS: { key: HiddenTab; label: string; description: string }[] = [
  { key: "begivenheder", label: "Begivenheder", description: "Kalender og begivenheder for gruppen" },
  { key: "medlemmer", label: "Medlemmer", description: "Liste over gruppens medlemmer" },
  { key: "medier", label: "Galleri", description: "Billeder og videoer delt i gruppen" },
  { key: "dokumenter", label: "Dokumenter", description: "Filer og dokumenter uploadet til gruppen" },
  { key: "undergrupper", label: "Undergrupper", description: "Liste over gruppens undergrupper" },
];

/**
 * The Danish above, as the messages module (i18n/messages/adminSettings.ts)
 * spreads it; the screens look each label up in the reader's language.
 */
export const SETTINGS_DA = {
  privacy: (p: PrivacyLevel): string => PRIVACY_LEVELS.find((l) => l.value === p)!.label,
  privacyWarning: (p: PrivacyLevel): string => PRIVACY_WARNINGS[p],
  tab: (key: HiddenTab): string => TOGGLEABLE_TABS.find((t) => t.key === key)!.label,
  tabDescription: (key: HiddenTab): string => TOGGLEABLE_TABS.find((t) => t.key === key)!.description,
};

/** The whole `hiddenTabs` array after one switch: ON means visible. */
export function withTabVisible(hidden: readonly string[] | null, key: HiddenTab, visible: boolean): HiddenTab[] {
  // The group document types `hiddenTabs` as plain strings; the server only ever sends these five.
  const rest = (hidden ?? []).filter((k) => k !== key) as HiddenTab[];
  return visible ? rest : [...rest, key];
}

/** `items` with the one at `i` moved one place up (-1) or down (1); unchanged at an end. */
export function moved<T>(items: readonly T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (i < 0 || j < 0 || i >= items.length || j >= items.length) return [...items];
  const next = [...items];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** The web's cap on application questions (and the server's). */
export const MAX_QUESTIONS = 5;
/** `MAX_GROUP_RULES` in next-app/lib/api/groupRules.ts — the server's cap, so "Tilføj regel" greys out before a 422. */
export const MAX_RULES = 15;
/** `MAX_GROUP_SIDEBAR_CARDS` in backend/src/schemas/groups.ts (OSO-594). */
export const MAX_CARDS = 10;
