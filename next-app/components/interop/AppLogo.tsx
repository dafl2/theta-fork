"use client";

import { useCallback, useState } from "react";
import { cn } from "@/components/ui/cn";

const SIZES = {
  xs: "h-4 w-4 text-[0.5625rem]",
  sm: "h-8 w-8 text-sm",
  md: "h-10 w-10 text-base",
  lg: "h-12 w-12 text-lg",
} as const;

/**
 * A connected app's logo (contracts §4) — the app's own URL, which Theta does
 * not host and which may not answer. When it is missing or fails, the app's
 * initial in a coloured circle stands in, so a byline, a chip or a settings
 * row never shows a broken image.
 */
export function AppLogo({
  name,
  logoUrl,
  size = "sm",
  alt = "",
  className,
}: {
  name: string;
  logoUrl: string | null | undefined;
  size?: keyof typeof SIZES;
  /** `""` (the default) beside a name already on screen. */
  alt?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const sizeClass = SIZES[size];
  /**
   * A server-rendered <img> can fail BEFORE hydration, and then React never
   * sees its `error` event — so the image is also checked when it mounts.
   */
  const checkLoaded = useCallback(
    (img: HTMLImageElement | null) => {
      if (img && logoUrl && img.complete && img.naturalWidth === 0) setBroken(logoUrl);
    },
    [logoUrl],
  );
  if (logoUrl && broken !== logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- the app's own host, not ours to optimise
      <img
        ref={checkLoaded}
        src={logoUrl}
        alt={alt}
        onError={() => setBroken(logoUrl)}
        className={cn("shrink-0 rounded-full border border-border bg-surface object-contain", sizeClass, className)}
      />
    );
  }
  return (
    <span
      aria-hidden={alt === "" ? true : undefined}
      role={alt === "" ? undefined : "img"}
      aria-label={alt === "" ? undefined : alt}
      data-testid="app-logo-fallback"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full bg-primary font-semibold leading-none text-primary-foreground",
        sizeClass,
        className,
      )}
    >
      {name.trim().slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}
