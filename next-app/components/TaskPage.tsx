"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { BackLink } from "./BackLink";
import { useBackPlace, type Place } from "./BackPlace";
import { PageHeader } from "./ui/PageHeader";
import { useTitle } from "@/lib/hooks/useTitle";
import { routeBefore } from "@/lib/routeHistory";

/**
 * A TASK'S OWN PAGE ON A PHONE (OSO-1532) — Anmeld, Om samtalen, a new invite
 * link: what is a dialog from `sm` up. Apple's sheets and NN/g's bottom
 * sheets agree that typing does not belong in something drawn over the page,
 * so on a phone the task gets the screen: a back link to wherever the reader
 * came from, named after it (`useBackPlace`), the task's title, and the same
 * form the dialog holds.
 *
 * `back` is the place it leads to when there is nothing to step back to, or
 * nothing known by name — a reload, or a link opened in a new tab.
 */
export function TaskPage({
  title,
  back,
  busy = false,
  children,
}: {
  title: string;
  back: Place;
  /**
   * The task is being done: the back link holds until it is, as a dialog
   * holds itself open. The phone's own back cannot be held; a task that can
   * be left mid-way says where its result went (the new invite link's
   * notice).
   */
  busy?: boolean;
  children: ReactNode;
}) {
  const place = useBackPlace(back);
  useTitle(title);
  return (
    <div className="mx-auto max-w-2xl p-4">
      <BackLink
        href={place.href}
        aria-disabled={busy || undefined}
        onClick={busy ? (e) => e.preventDefault() : undefined}
        className={busy ? "pointer-events-none opacity-50" : undefined}
      >
        {place.label}
      </BackLink>
      <PageHeader title={title} className="mt-2" />
      {children}
    </div>
  );
}

/** Done with the task: back where the reader came from, else to `fallback`. */
export function useLeaveTaskPage(fallback: string, here?: { readonly current: boolean }) {
  const router = useRouter();
  const own = useStillHere();
  return () => {
    if (!(here ?? own).current) return;
    if (routeBefore(window.location.pathname) != null) router.back();
    else router.replace(fallback);
  };
}

/**
 * WHETHER THIS PAGE IS STILL OPEN — this instance, not its address: Back
 * while a form sent, then Forward to the same form, is a new page. A late
 * answer to the old one moves nobody (Strict Mode's second mount sets it again).
 */
export function useStillHere() {
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return here;
}
