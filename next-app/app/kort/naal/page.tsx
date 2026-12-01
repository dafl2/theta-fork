import type { Metadata } from "next";
import { PinPage } from "./PinPage";
import { getT } from "@/lib/i18n/server";
import mp from "@/lib/i18n/messages/cPin";

/** A title, though only the app's WebView opens it (WCAG 2.4.2): "Placering | Theta". */
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT(mp)).placeLabel };
}

/**
 * THE APP'S PIN PICKER (spec 2026-11-03 group pins, decision 13): the web's
 * pin picker full-bleed inside a WebView, opened by the native forms. The
 * current pin (a group's or event's chosen, public place) may come as
 * `?lat=&lng=`; nothing else positional goes in the URL. `?mode=group` is a
 * group's one "Placering" field (OSO-1329): areas too, the current one as `?token=`.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ lat?: string; lng?: string; mode?: string; token?: string }>;
}) {
  const { lat, lng, mode, token } = await searchParams;
  const a = Number(lat);
  const b = Number(lng);
  const start = lat && lng && Number.isFinite(a) && Number.isFinite(b) ? { lat: a, lng: b } : null;
  const area = token && /^(land|region|kommune|postnummer):[a-z0-9]+$/.test(token) ? token : null;
  return mode === "group" ? <PinPage group start={start} token={area} /> : <PinPage start={start} />;
}
