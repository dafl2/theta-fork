"use client";

import { usePathname } from "next/navigation";
import { MenuFrame, MenuColumnOutlet } from "@/components/NavigationPending";
import { isStandalonePage } from "@/lib/standalonePages";

export default function BegivenhederLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  // An event's public sign-up page (OSO-785) is the page and nothing beside it.
  if (isStandalonePage(pathname)) return children;
  return (
    <MenuFrame>
      {/* A link to another page beside the menu: its column stands here. */}
      <MenuColumnOutlet>
        <div className="flex-1 min-w-0">{children}</div>
      </MenuColumnOutlet>
    </MenuFrame>
  );
}
