import { locationLabel, lookupLocation } from "../../../next-app/lib/locations";
import { useLocale, useT } from "../i18n";
import m from "../i18n/messages/pin";
import { NavRow } from "../ui/List";
import { usePlacePicker, type GroupPlace } from "./PinPickerScreen";

/** What a group's place reads as: the pin's address or "Nålen er sat", the area's name, or null for none. */
export function usePlaceText(place: GroupPlace): string | null {
  const tm = useT(m);
  const locale = useLocale();
  if (place.point) return place.address ?? tm.pinSet;
  const area = lookupLocation(place.baseLocation);
  return area ? locationLabel(area, locale) : place.baseLocation;
}

/**
 * A group's one "Placering" row (OSO-1329): an area or a pin, chosen in the
 * web's field (`/kort/naal?mode=group`, PinPickerScreen). The event form has its own Sted card.
 */
export function PlaceRow({ place, onPick }: { place: GroupPlace; onPick: (next: GroupPlace) => void }) {
  const tm = useT(m);
  const pick = usePlacePicker();
  const text = usePlaceText(place);
  return <NavRow label={tm.place} value={text ?? tm.none} onPress={() => pick(place, onPick)} />;
}
