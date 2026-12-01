"use client";

import type { ReactNode } from "react";
import { AdminFrame, AdminSectionPageLoading, isAdminPath } from "@/components/AdminSection";
import { PendingOutlet } from "@/components/NavigationPending";
import { PendingTabProvider, usePendingTab } from "@/components/PendingTab";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { useScrollFloor } from "@/lib/hooks/useScrollFloor";

/**
 * THE SITE'S ADMINISTRATION: its own menu, Dashboard and Feedback log, beside
 * the page (`AdminSection`). For somebody who is not a site admin there is
 * nothing to navigate — the page alone says so.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  if (!isLoading && !me?.can.administerSite) return children;
  return (
    <PendingTabProvider>
      <AdminFrame>
        <AdminPage>{children}</AdminPage>
      </AdminFrame>
    </PendingTabProvider>
  );
}

const adminPlaceholder = (path: string) => <AdminSectionPageLoading path={path} />;

/**
 * The page — or, from the tap on a tab (`PendingTab`) or a menu row
 * (`NavigationPending`) until it arrives, its placeholder.
 */
function AdminPage({ children }: { children: ReactNode }) {
  const pending = usePendingTab();
  // A tab change never shortens the page under the reader (`useScrollFloor`).
  const floor = useScrollFloor<HTMLDivElement>();
  return (
    <div ref={floor}>
      <PendingOutlet claims={isAdminPath} placeholder={adminPlaceholder}>
        {pending ? <AdminSectionPageLoading path={pending.href} /> : children}
      </PendingOutlet>
    </div>
  );
}
