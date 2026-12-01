"use client";

import { Avatar } from "@/components/ui/Avatar";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/settings";
import comments from "@/lib/i18n/messages/cComments";

/**
 * UDSEENDE'S SAMPLE (OSO-1243/1244/1245): a small made-up post — a name, a
 * time, a few lines with one link — drawn with the post card's type and
 * tokens, so a change of size, weight or contrast shows here at once. It is
 * not a `PostCard`: there is no post behind it. The app has its own
 * (mobile/src/settings/AppearanceSample.tsx).
 *
 * A picture of the settings around it, so hidden from a screen reader (a
 * made-up post read out between them is noise), and its link goes nowhere:
 * an `<a>` with no `href`, so the running-text link rules still draw it.
 *
 * Under the post, a comment's own "Reagér" and "Svar" (OSO-1339): Theta's
 * words, taken from where the real ones live, so a change of language shows
 * here as well as one of size or colour.
 */
export function AppearanceSample() {
  const t = useT(m);
  const tc = useT(comments);
  return (
    <div aria-hidden className="bg-surface rounded-2xl border border-border p-6 shadow-sm">
      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-4">{t.sampleHeading}</h3>
      <div className="flex items-center gap-2">
        <Avatar name={t.sampleName} alt="" size="sm" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{t.sampleName}</p>
          <p className="text-xs text-muted-foreground">{t.sampleTime}</p>
        </div>
      </div>
      <p className="prose text-content text-foreground leading-relaxed mt-2">
        {/* eslint-disable-next-line jsx-a11y/anchor-is-valid -- a picture of how a link looks, inside an aria-hidden sample; it goes nowhere on purpose */}
        {t.sampleText} <a className="text-primary">{t.sampleLink}</a>
      </p>
      <div className="mt-2 flex gap-4 text-xs font-semibold text-muted-foreground">
        <span className="py-1">{tc.react}</span>
        <span className="py-1">{tc.reply}</span>
      </div>
    </div>
  );
}
