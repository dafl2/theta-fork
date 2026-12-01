/**
 * CHANNEL MODE BEFORE FIRST PAINT (OSO-855)
 *
 * The mode is read on the client (a copy of the server's opt-in is kept in
 * `localStorage` for exactly this script, `mode.ts`), so the server renders every page in the
 * ordinary layout and the shell takes over after hydration: a reload painted
 * the feed's three columns (or a group tab's cover card) and then jumped.
 * The root layout's boot script runs this first, like the theme: it marks
 * `<html>` so `ChannelShell` can reserve the sidebar and hold back a page it is
 * about to replace. `ChannelShell` removes the mark once the mode is read.
 *
 * NOT "use client": the server layout interpolates these strings.
 *
 * The key is `mode.ts`'s `theta:experiment:channels`, spelled here
 * because that module is client-only; `__tests__/channelBoot.test.tsx` runs this string
 * against `setChannelMode` to hold the two together. The timeout lets the page
 * show if the app's JavaScript never arrives.
 *
 * It also hands the reserved column the width the reader dragged the sidebar
 * to, clamped as `useResizableWidth` clamps it, or a reload would paint the
 * default and then jump sideways at hydration.
 */
export const CHANNEL_BOOT_ATTR = "data-channel-boot";

export const SIDEBAR_WIDTH_KEY = "theta-channel-sidebar-width";
export const SIDEBAR_WIDTH = { initial: 256, min: 200, max: 480 };
/** Set on `<html>` by the script; only the boot column reads it. */
export const BOOT_NAV_WIDTH_VAR = "--channel-boot-nav";

export const CHANNEL_BOOT_SCRIPT = `try{if(localStorage.getItem("theta:experiment:channels")==="on"){var c=document.documentElement;c.setAttribute("${CHANNEL_BOOT_ATTR}","");var w=+localStorage.getItem("${SIDEBAR_WIDTH_KEY}");if(w)c.style.setProperty("${BOOT_NAV_WIDTH_VAR}",Math.min(${SIDEBAR_WIDTH.max},Math.max(${SIDEBAR_WIDTH.min},Math.round(w)))+"px");setTimeout(function(){c.removeAttribute("${CHANNEL_BOOT_ATTR}")},4000)}}catch(e){}`;
