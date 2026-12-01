"use client";

import { useId } from "react";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cSubGroupTree";
import { WHO_CHOICES, type Who } from "@/lib/subGroupWho";

/** An answer's label and its line of help, in the reader's language. */
export function whoText(t: (typeof m)["da"], who: Who, parentName: string | null) {
  switch (who) {
    case "members":
      return { label: t.whoMembers(parentName), help: t.whoMembersHelp };
    case "membersApproval":
      return { label: t.whoMembersApproval(parentName), help: t.whoMembersApprovalHelp };
    case "everyone":
      return { label: t.whoEveryone, help: t.whoEveryoneHelp };
    case "everyoneApproval":
      return { label: t.whoEveryoneApproval, help: t.whoEveryoneApprovalHelp };
    case "invited":
      return { label: t.whoInvited, help: t.whoInvitedHelp };
  }
}

/**
 * "HVEM KAN FINDE OG BLIVE MEDLEM?" (D17, OSO-1452): a sub-group's one
 * question, in place of "Hvem er gruppen for?" + Offentlig / Privat / Skjult.
 * Each answer is an `audience` + `privacyLevel` pair (`lib/subGroupWho.ts`).
 * Used by the create-sub-group forms and the sub-group's settings; the app
 * draws the same words natively.
 *
 * Plain rows, no card per answer: a radio, the answer in bold and a muted
 * line of help, read out as the radio's description (as `ui/Checkbox`).
 *
 * `parentName` is the direct parent's name; `null` when the viewer may not
 * see it, and the answers then say "overgruppen".
 */
export function WhoChoice({
  value,
  onChange,
  parentName,
  className,
}: {
  value: Who;
  onChange: (who: Who) => void;
  parentName: string | null;
  className?: string;
}) {
  const t = useT(m);
  const ids = useId();
  return (
    <fieldset className={className}>
      <legend className="mb-1 text-sm font-medium text-foreground">{t.whoLegend}</legend>
      {WHO_CHOICES.map((who) => {
        const { label, help } = whoText(t, who, parentName);
        return (
          // The whole row picks the answer, and is at least 44px to tap.
          <label key={who} className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
            <input
              type="radio"
              name={`${ids}-who`}
              value={who}
              checked={value === who}
              onChange={() => onChange(who)}
              // Named by its label alone, with the help line as its description.
              aria-labelledby={`${ids}-${who}-label`}
              aria-describedby={`${ids}-${who}`}
              className="mt-0.5 h-4 w-4 shrink-0 accent-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:forced-color-adjust-auto"
            />
            <span className="min-w-0">
              <span id={`${ids}-${who}-label`} className="block text-sm font-semibold text-foreground break-words">
                {label}
              </span>
              <span id={`${ids}-${who}`} className="block text-xs text-muted-foreground">
                {help}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
