import { useLocalSearchParams } from "expo-router";

import { EditEventScreen } from "../../../../../src/events/EventFormScreens";

/**
 * One part of an event, edited (OSO-1268): `?del=info|details|groups`, the
 * web's `/begivenheder/{id}?rediger=<part>` (src/shell/routes.ts). Native only.
 */
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EditEventScreen id={Number(id)} />;
}
