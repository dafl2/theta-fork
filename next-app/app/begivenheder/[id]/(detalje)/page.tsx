import type { Metadata } from "next";
import { eventMetadata } from "@/lib/eventMetadata";
import EventDetailClient from "../EventDetailClient";

/** The event page's link preview — see `lib/eventMetadata.ts` (OSO-394). */
export function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return eventMetadata(params);
}

export default function EventDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <EventDetailClient params={params} />;
}
