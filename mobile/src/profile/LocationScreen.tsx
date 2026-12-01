import { useNavigation, useRouter } from "expo-router";
import { useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Keyboard } from "react-native";

import { locationLabel, locationTypeLabel, lookupLocation, searchLocations } from "../../../next-app/lib/locations";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/profile";
import { stackHref } from "../shell/routes";
import { useShell } from "../shell/Shell";
import { StackTabContext } from "../shell/WebScreen";
import { ButtonRow, ChoiceRow, FieldRow, ListScreen, Section } from "../ui/List";

/**
 * THE LOCATION PICKER (spec 2026-09-25 §2.3 Placering): the web's
 * LocationPicker (next-app/components/LocationPicker.tsx) as a pushed search
 * list over the same vendored places (`next-app/lib/locations`), with "Ryd".
 * A native-only route, `profil/placering`; a group's Placering can push it too.
 *
 *   const pickLocation = useLocationPicker();
 *   pickLocation(current, (token) => setLocation(token));
 *
 * The choice travels back through a callback held here, not the route: one
 * picker is open at a time, and a form keeps its own unsaved state.
 */
let pending: { value: string | null; onPick: (token: string | null) => void } | null = null;

export function useLocationPicker() {
  const router = useRouter();
  const tab = useContext(StackTabContext);
  return useCallback(
    (value: string | null, onPick: (token: string | null) => void) => {
      pending = { value, onPick };
      router.push(stackHref(tab, "/profil/placering") as never);
    },
    [router, tab],
  );
}

export function LocationScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { dockSpace } = useShell();
  const tm = useT(m);
  const locale = useLocale();
  const [value] = useState(() => pending?.value ?? null);
  const [term, setTerm] = useState("");
  const current = lookupLocation(value);
  // The web's picker shows 8; a phone list can hold a screenful. Searched after the field has
  // drawn the keystroke, so its placeholder goes at once, not when the results come.
  const searched = useDeferredValue(term);
  const results = useMemo(() => searchLocations(searched, 30), [searched]);

  useLayoutEffect(() => navigation.setOptions({ title: tm.location }), [navigation, tm]);

  // However it is left (a pick, the header's ‹, a swipe), the keyboard goes as it leaves, not after.
  useEffect(() => navigation.addListener("beforeRemove", () => Keyboard.dismiss()), [navigation]);

  const pick = (token: string | null) => {
    pending?.onPick(token);
    pending = null;
    router.back();
  };

  return (
    <ListScreen dockSpace={dockSpace}>
      <Section>
        <FieldRow
          label={tm.search}
          labelHidden
          value={term}
          onChangeText={setTerm}
          placeholder={tm.searchPlaceholder}
          autoFocus
          autoCorrect={false}
          returnKeyType="search"
        />
      </Section>
      {current && !term && (
        <Section title={tm.chosen}>
          <ChoiceRow label={locationLabel(current, locale)} hint={locationTypeLabel(current.type, locale)} selected onPress={() => router.back()} />
          <ButtonRow label={tm.clear} destructive onPress={() => pick(null)} />
        </Section>
      )}
      {results.length > 0 && (
        <Section>
          {results.map((l) => (
            <ChoiceRow key={l.token} label={locationLabel(l, locale)} hint={locationTypeLabel(l.type, locale)} selected={l.token === value} onPress={() => pick(l.token)} />
          ))}
        </Section>
      )}
    </ListScreen>
  );
}
