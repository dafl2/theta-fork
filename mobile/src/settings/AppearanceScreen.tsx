import { useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useEffect, useState } from "react";

import { LOCALES, useLocale, useT, type Locale } from "../i18n";
import m from "../i18n/messages/settings";
import ui from "../i18n/messages/ui";
import { SettingsTabs } from "./SettingsTabs";
import { useUpdateMe } from "../profile/hooks";
import { useShell } from "../shell/Shell";
import * as Haptics from "../ui/haptics";
import { ChoiceRow, ListScreen, Section, SwitchRow } from "../ui/List";
import { useToast } from "../ui/Toast";
import { AppearanceSample } from "./AppearanceSample";
import {
  isThemeChoice,
  setLookChoice,
  setThemeChoice,
  TEXT_SIZES,
  themeChoice,
  useLook,
  type LookChoices,
  type TextSize,
  type ThemeChoice,
} from "./appearance";

const CHOICES = [
  { value: "system", label: "themeSystem" },
  { value: "light", label: "themeLight" },
  { value: "dark", label: "themeDark" },
] as const satisfies readonly { value: ThemeChoice; label: keyof (typeof m)["da"] }[];

/** Every locale the core knows has a label here, or tsc says so. */
const LANGUAGE_LABEL = {
  da: "languageDanish",
  en: "languageEnglish",
  kl: "languageGreenlandic",
} as const satisfies Record<Locale, keyof (typeof m)["da"]>;
const LANGUAGES = LOCALES.map((value) => ({ value, label: LANGUAGE_LABEL[value] }));

const TEXT_SIZE_LABEL = {
  small: "textSizeSmall",
  normal: "textSizeNormal",
  large: "textSizeLarge",
  larger: "textSizeLarger",
} as const satisfies Record<TextSize, keyof (typeof m)["da"]>;

/**
 * Udseende (next-app/app/indstillinger/udseende/page.tsx): Tema,
 * Tekststørrelse, Ekstra tydelig tekst, Høj kontrast, Vibrationer (the app's
 * own, on this phone only: src/ui/haptics.ts), Sprog, and last a sample post.
 * Each applies at once to the app and to web pages opened from now on
 * (src/settings/appearance.ts), and is saved to the account (`users.theme`,
 * `textSize`, `boldText`, `highContrast`), which the web and other phones
 * adopt. If that save fails the phone is put back, as with the language: the
 * account would flip it back at the next sign-in anyway.
 *
 * Tekststørrelse is a list of choices, as Tema is here, where the web has a
 * segmented control: a row is a 44pt radio a screen reader names as one.
 * A switch the phone itself turns on (Fed tekst, more contrast) shows on and
 * cannot be turned off here; the line under it says why.
 */
export function AppearanceScreen() {
  const { dockSpace, me } = useShell();
  const tm = useT(m);
  const tu = useT(ui);
  const toast = useToast();
  const updateMe = useUpdateMe(me?.id ?? 0);
  const [choice, setChoice] = useState(themeChoice);
  // The account's theme, adopted while this screen is open (app/_layout.tsx).
  const accountTheme = me?.theme;
  useEffect(() => {
    if (isThemeChoice(accountTheme)) setChoice(accountTheme);
  }, [accountTheme]);
  const pick = async (value: ThemeChoice) => {
    const previous = choice;
    setChoice(value);
    setThemeChoice(value);
    // `theme` absent from `me`: a server older than the field, which would refuse it.
    // Written even when `me` already says so: `me` is the account as last
    // read, and a quick tap away and back finds it on the first value still.
    if (!me || !("theme" in me)) return;
    try {
      await updateMe({ theme: value });
    } catch {
      setChoice(previous);
      setThemeChoice(previous);
      toast(tu.changeNotSaved);
    }
  };
  const look = useLook();
  const [haptics, setHaptics] = useState(Haptics.hapticsOn);
  /** This phone at once, then the account; put back (and thrown, for the caller to say so) if that fails. */
  const save = async <K extends keyof LookChoices>(key: K, value: LookChoices[K]) => {
    const previous = look[key];
    setLookChoice(key, value);
    if (!me || !(key in me)) return;
    try {
      await updateMe({ [key]: value });
    } catch (e) {
      setLookChoice(key, previous);
      throw e;
    }
  };
  return (
    <ListScreen dockSpace={dockSpace}>
      <Stack.Screen options={{ title: tm.title }} />
      <SettingsTabs active="udseende" />
      <Section title={tm.themeHeading} footer={tm.themeIntro}>
        {CHOICES.map(({ value, label }) => (
          <ChoiceRow key={value} label={tm[label]} selected={choice === value} onPress={() => void pick(value)} />
        ))}
      </Section>
      <Section title={tm.textSizeHeading} footer={tm.textSizeIntro}>
        {TEXT_SIZES.map((value) => (
          <ChoiceRow
            key={value}
            label={tm[TEXT_SIZE_LABEL[value]]}
            selected={look.textSize === value}
            onPress={() => save("textSize", value).catch(() => toast(tu.changeNotSaved))}
          />
        ))}
      </Section>
      <Section footer={tm.boldTextIntro}>
        <SwitchRow
          label={tm.boldTextHeading}
          value={look.bold}
          locked={look.phoneBold}
          hint={look.phoneBold ? tm.boldTextFromPhone : undefined}
          onChange={(next) => save("boldText", next)}
        />
      </Section>
      <Section footer={tm.highContrastIntro}>
        <SwitchRow
          label={tm.highContrastHeading}
          value={look.contrast}
          locked={look.phoneContrast}
          hint={look.phoneContrast ? tm.highContrastFromPhone : undefined}
          onChange={(next) => save("highContrast", next)}
        />
      </Section>
      <Section footer={tm.hapticsIntro}>
        <SwitchRow
          label={tm.hapticsHeading}
          value={haptics}
          onChange={(next) => {
            setHaptics(next);
            Haptics.setHapticsOn(next);
            // Turned on: one tick, so you feel what you chose.
            if (next) Haptics.selectionAsync().catch(() => {});
          }}
        />
      </Section>
      {me && <LanguageSection meId={me.id} />}
      {/* Last, under Sprog too: the sample shows each choice above, the language included (OSO-1339). */}
      <Section title={tm.sampleHeading}>
        <AppearanceSample />
      </Section>
    </ListScreen>
  );
}

/**
 * THE LANGUAGE SETTING (docs/i18n/README.md), shown always: the web hides its
 * own behind `THETA_I18N`, which the app cannot read.
 *
 * The choice is `users.locale` (`PATCH /me`) — the same field the web's setting
 * writes, so it follows the person to the web and back. The app's locale is
 * `me.locale` (app/_layout.tsx), so `refreshMe` switches the screens; every
 * cached query is then read again for the server-written text in it (error
 * messages, notification lines), as the web's reload does.
 */
function LanguageSection({ meId }: { meId: number }) {
  const tm = useT(m);
  const tu = useT(ui);
  const locale = useLocale();
  const updateMe = useUpdateMe(meId);
  const qc = useQueryClient();
  const toast = useToast();
  // Ticked at once; `me.locale` catches up when /me is read again, and from
  // then on it is the answer — a change made on the web included.
  const [picked, setPicked] = useState<Locale | null>(null);
  useEffect(() => setPicked(null), [locale]);
  const shown = picked ?? locale;

  const choose = async (next: Locale) => {
    if (next === shown) return;
    setPicked(next);
    try {
      await updateMe({ locale: next });
      void qc.invalidateQueries();
    } catch {
      setPicked(null);
      toast(tu.changeNotSaved);
    }
  };

  return (
    <Section title={tm.languageHeading} footer={tm.languageIntro}>
      {LANGUAGES.map(({ value, label }) => (
        // Each name is in its own language, so it is read in that voice (WCAG 3.1.2).
        <ChoiceRow key={value} label={tm[label]} lang={value} selected={shown === value} onPress={() => void choose(value)} />
      ))}
    </Section>
  );
}
