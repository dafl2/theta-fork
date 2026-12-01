import { EventDetailLoading } from "@/components/EventDetailLoading";

/**
 * AN EVENT ANSWERS A TAP AT ONCE: this page reads the event on the server
 * before it answers, and the boundary — fetched ahead in production — puts the
 * page's own loading view on screen meanwhile. In the `(detalje)` route group
 * so the event's Diskussion and post pages keep their own.
 */
export default function Loading() {
  return <EventDetailLoading />;
}
