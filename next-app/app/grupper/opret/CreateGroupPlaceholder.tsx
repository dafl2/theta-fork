"use client";

import { Card } from "@/components/ui/Card";
import { Loader } from "@/components/ui/Loading";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupCreate";
import { PageTitle, TOP_WIDTH } from "./parts";
import { StartChoice, pathOf } from "./StartChoice";

/**
 * `/grupper/opret` before it can draw (OSO-1034): its title and, for a new
 * group, the start box drawn disabled — the page's frame, there at once — and
 * under them nothing for a second, then the loader, where the form will come
 * (2026-10-23, Thea: "make it simple"). The page's Suspense fallback, its own
 * wait for the session and NavigationPending all draw it, in the app too
 * (`native:` hides the heading the app's own header already shows).
 */
export function CreateGroupPlaceholder({
  subGroup = false,
  start = null,
}: {
  subGroup?: boolean;
  /** The address's `?start=`: the start box drawn as it will be, large or folded to one line. */
  start?: string | null;
}) {
  const t = useT(m);
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title={subGroup ? t.createSubGroup : t.createNewGroup} />
      {!subGroup && (
        <Card className={`${TOP_WIDTH} mb-4`}>
          <StartChoice chosen={pathOf(start)} onChoose={() => {}} disabled />
        </Card>
      )}
      <Loader />
    </div>
  );
}
