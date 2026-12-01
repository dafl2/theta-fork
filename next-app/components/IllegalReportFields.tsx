"use client";

import { useId, type ReactNode } from "react";
import { ILLEGAL_CONTENT_CATEGORIES, type IllegalContentCategory } from "@/lib/api/contentReports";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/illegalReport";
import { Textarea } from "./ui/Textarea";

/**
 * "ULOVLIGT INDHOLD" (OSO-1594), the parts the post, comment and person forms
 * share: the first choice between the group's admins and Theta, and under
 * Theta the six categories with the text "Andet ulovligt" needs.
 */
export type ReportRoute = "rules" | "illegal";

const RADIO =
  "mt-0.5 h-4 w-4 shrink-0 accent-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring forced-colors:forced-color-adjust-auto";

/** One radio row: the whole row picks it, and is at least 44px to tap. */
function Choice({
  name,
  checked,
  onChange,
  label,
  hint,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5">
      <input type="radio" name={name} checked={checked} onChange={onChange} className={RADIO} />
      <span className="text-sm text-foreground">
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-foreground">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** The form's first choice. `rulesHint` says whose admins the rules route reaches. */
export function ReportRouteChoice({
  value,
  onChange,
  rulesHint,
}: {
  value: ReportRoute | null;
  onChange: (route: ReportRoute) => void;
  rulesHint: string;
}) {
  const t = useT(m);
  const name = useId();
  return (
    <Group legend={t.routeLegend}>
      <Choice name={name} checked={value === "rules"} onChange={() => onChange("rules")} label={t.routeRules} hint={rulesHint} />
      <Choice name={name} checked={value === "illegal"} onChange={() => onChange("illegal")} label={t.routeIllegal} hint={t.routeIllegalHint} />
    </Group>
  );
}

/** Whether an illegal-content report may be sent: a category, and words with "Andet ulovligt". */
export function illegalReportReady(category: IllegalContentCategory | null, text: string): boolean {
  return category != null && (category !== "other" || text.trim() !== "");
}

/** The six categories. */
export function IllegalCategoryChoice({
  value,
  onChange,
}: {
  value: IllegalContentCategory | null;
  onChange: (category: IllegalContentCategory) => void;
}) {
  const t = useT(m);
  const name = useId();
  return (
    <Group legend={t.categoryLegend}>
      {ILLEGAL_CONTENT_CATEGORIES.map((c) => (
        <Choice key={c} name={name} checked={value === c} onChange={() => onChange(c)} label={t.category(c)} />
      ))}
    </Group>
  );
}

/** The reporter's own words: optional, required under "Andet ulovligt". */
export function IllegalReportText({
  category,
  value,
  onChange,
}: {
  category: IllegalContentCategory | null;
  value: string;
  onChange: (text: string) => void;
}) {
  const t = useT(m);
  const id = useId();
  const required = category === "other";
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-foreground">
        {required ? t.moreRequired : t.more}
      </label>
      <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} maxLength={1000} rows={3} required={required} aria-required={required} />
    </div>
  );
}
