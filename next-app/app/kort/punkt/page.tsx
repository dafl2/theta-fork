import type { Metadata } from "next";
import { EventMap } from "@/components/EventMap";
import { getT } from "@/lib/i18n/server";
import mg from "@/lib/i18n/messages/groups";

/** A title, though only the app's WebView opens it (WCAG 2.4.2): "Kort | Theta". */
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(mg)).map };
}

/**
 * THE APP'S EVENT MAP (spec 2026-11-03 group pins, decision 14): the web's
 * EventMap full-bleed inside a small WebView on the native event page.
 * `?lat=&lng=` carries the event's public place only; without a valid point
 * the page is empty.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ lat?: string; lng?: string }> }) {
  const { lat, lng } = await searchParams;
  const a = lat ? Number(lat) : NaN;
  const b = lng ? Number(lng) : NaN;
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  const t = await getT(mg);
  return (
    <div className="fixed inset-0 z-50 bg-surface [&>div]:mt-0 [&>div]:h-full [&>div>div:first-child]:h-full [&>div>div:first-child]:rounded-none [&>div>div:first-child]:border-0 [&>div>a]:hidden">
      {/* The page's heading, for a screen reader only (OSO-1339). */}
      <h1 className="sr-only">{t.map}</h1>
      <EventMap point={{ lat: a, lng: b }} address={null} />
    </div>
  );
}
