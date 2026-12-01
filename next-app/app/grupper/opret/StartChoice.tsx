"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupCreate";
import { START_ICON } from "@/lib/createGroupIcons";
import { Fold } from "@/components/ui/Fold";
import { Icon, choiceCard } from "./parts";

export type Path = "form" | "wizard";

/** The way in an address's `?start=` names (`hurtig`, `trin`), or none. */
export function pathOf(start: string | null): Path | null {
  return start === "hurtig" ? "form" : start === "trin" ? "wizard" : null;
}

const PATHS: { path: Path; icon: readonly string[]; title: "startQuick" | "startGuided"; time: "startQuickTime" | "startGuidedTime"; description: "startQuickDescription" | "startGuidedDescription" }[] = [
  { path: "form", icon: START_ICON.quick, title: "startQuick", time: "startQuickTime", description: "startQuickDescription" },
  {
    path: "wizard",
    icon: START_ICON.guided,
    title: "startGuided",
    time: "startGuidedTime",
    description: "startGuidedDescription",
  },
];

/**
 * "Hvordan vil du starte?" (OSO-1174): one box with two large cards. On the
 * first pick the question fades out for good and the box squeezes to the two
 * cards as one line each, above the form or the wizard. The cards stay the
 * same cards: only their height changes while their large and one-line
 * contents cross-fade. The chosen card carries an arrow instead of a tick: a
 * click on it opens the box again and closes it; picking the other card
 * closes it. One radio group throughout, so the focus stays on the radio it
 * was on.
 */
export function StartChoice({
  chosen,
  onChoose,
  disabled = false,
}: {
  chosen: Path | null;
  onChoose: (path: Path) => void;
  /** While a group is being made from what is on screen. */
  disabled?: boolean;
}) {
  const t = useT(m);
  const ids = useId();
  const [open, setOpen] = useState(false);
  /** The first squeeze: the one-line contents start fading in a moment after the box starts to shrink. */
  const [first, setFirst] = useState(false);
  // A way in set from outside (the browser's back and forward): its one-line row again.
  const [shown, setShown] = useState(chosen);
  if (shown !== chosen) {
    setShown(chosen);
    setOpen(false);
  }
  const compact = chosen !== null && !open;

  const pick = (path: Path) => {
    if (path === chosen) {
      setOpen((o) => !o);
      setFirst(false);
      return;
    }
    setFirst(chosen === null);
    setOpen(false);
    onChoose(path);
  };

  return (
    <div className="p-4">
      <Fold open={chosen === null}>
        <h2 className="text-base font-semibold text-foreground">{t.startQuestion}</h2>
        <p className="mb-3 mt-0.5 text-xs text-muted-foreground">{t.startHelp}</p>
      </Fold>
      <div role="radiogroup" aria-label={t.startQuestion} className="grid grid-cols-2 gap-2 sm:gap-3">
        {PATHS.map(({ path, icon, title, time, description }) => {
          const on = chosen === path;
          return (
            <label
              key={path}
              // The chosen card keeps its 1px border and padding; the thicker ring is drawn inside it, so nothing shifts.
              className={`relative flex min-w-0 flex-col justify-center ${choiceCard(on, "transition-[padding,color,background-color,border-color]", "transition-[padding]")} ${on ? "shadow-[inset_0_0_0_1px_var(--color-ring)]" : ""} duration-300 ease-in-out has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 motion-reduce:transition-none ${
                compact ? "px-2.5 py-2 sm:px-3" : "px-3.5 pb-4 pt-5"
              }`}
            >
              <input
                type="radio"
                name={`${ids}-start`}
                checked={on}
                disabled={disabled}
                onChange={() => pick(path)}
                // A click on the chosen card changes nothing, so it comes here: it opens or closes the box.
                onClick={() => on && pick(path)}
                aria-labelledby={`${ids}-${path}-title`}
                aria-describedby={on ? `${ids}-${path}-about ${ids}-${path}-toggle` : `${ids}-${path}-about`}
                className="sr-only"
              />
              <Fold open={!compact} fadeInDelay={chosen === null ? "" : "delay-100"}>
                <span className="flex flex-col items-center gap-2 text-center">
                  <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary-muted text-primary">
                    <Icon paths={icon} size={28} />
                  </span>
                  <span id={`${ids}-${path}-title`} className="text-base font-semibold text-foreground">
                    {t[title]}
                  </span>
                  <span id={`${ids}-${path}-about`} className="flex flex-col items-center gap-2">
                    <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                      <Icon paths={START_ICON.clock} size={14} />
                      {t[time]}
                    </span>
                    <span className="text-xs text-muted-foreground">{t[description]}</span>
                  </span>
                </span>
              </Fold>
              <Fold open={compact} fadeInDelay={first ? "delay-100" : ""}>
                <span aria-hidden className="flex items-center gap-2.5 pr-7 text-left">
                  {/* On a phone the cards drop their icon, and a name too long for the row wraps by word; both cards keep one height. */}
                  <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-muted text-primary sm:flex">
                    <Icon paths={icon} size={18} />
                  </span>
                  <span className="min-w-0 text-sm font-semibold text-foreground sm:text-[0.9375rem]">{t[title]}</span>
                </span>
              </Fold>
              {on && (
                <>
                  {/* What a click on it does, said after its name. */}
                  <span id={`${ids}-${path}-toggle`} className="sr-only">
                    {compact ? t.startShowChoices : t.startHideChoices}
                  </span>
                  <span
                    aria-hidden
                    className={`absolute right-1.5 flex h-6 w-6 items-center justify-center text-primary transition-[top] duration-300 ease-in-out motion-reduce:transition-none forced-colors:text-[color:Highlight] ${
                      // In place while the card changes height: the same top as the one-line card's icon.
                      compact ? "top-1.5 sm:top-3" : "top-3"
                    }`}
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.25"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={`transition-transform duration-300 ease-in-out motion-reduce:transition-none ${compact ? "rotate-180" : ""}`}
                    >
                      <path d="m18 15-6-6-6 6" />
                    </svg>
                  </span>
                </>
              )}
            </label>
          );
        })}
      </div>
      {/* OSO-1410: "+" can look like the way to find groups. Gone with the question once a way in is chosen. */}
      <Fold open={chosen === null}>
        <p className="mt-3 text-center text-xs text-muted-foreground">
          {t.startExplore}{" "}
          <Link href="/grupper" className="text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {t.startExploreLink}
          </Link>
        </p>
      </Fold>
    </div>
  );
}
