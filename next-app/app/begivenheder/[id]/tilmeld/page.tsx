import type { Metadata } from "next";
import { eventMetadata } from "@/lib/eventMetadata";
import { EventSignupPage } from "./EventSignupPage";

/** The sign-up page's link preview: the event's card, "Tilmeld dig" in front (OSO-785). */
export function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return eventMetadata(params, { signupPage: true });
}

export default async function EventSignupRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EventSignupPage eventId={/^\d+$/.test(id) ? Number(id) : 0} />;
}
