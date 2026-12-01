import { Loader } from "@/components/ui/Loading";

/**
 * THE DISCUSSION TAB ANSWERS A TAP AT ONCE. This page reads the group's first
 * posts on the server before it answers, so without a boundary the router
 * held the previous tab on screen for that read (~400ms in production). The
 * boundary is part of what production fetches ahead, so the tap is answered
 * at once — by the marked tab, and from a second on by the loader — while the
 * posts stream in.
 *
 * IN A ROUTE GROUP, `(diskussion)`, so it wraps this one page and not the
 * other tabs: those read nothing on the server, are fetched ahead whole, and
 * would otherwise wait on a boundary they do not need.
 */
export default function Loading() {
  return <Loader />;
}
