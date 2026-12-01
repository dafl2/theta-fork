import { CreateEventScreen } from "../../../../src/events/EventFormScreens";

/**
 * The web's `/begivenheder/opret` (OSO-1268), with its `?gruppe=` and the
 * bot's draft. A static route beside `[id]`, which it wins over.
 */
export default function Screen() {
  return <CreateEventScreen />;
}
