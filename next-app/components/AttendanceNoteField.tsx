"use client";

import { useId } from "react";
import { Textarea } from "@/components/ui/Textarea";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventAttendance";

/** A request's note, as the server caps it (`ATTENDANCE_TEXT_MAX`). */
export const ATTENDANCE_NOTE_MAX = 500;

/**
 * The note to the organisers: labelled, at most 500 characters, and a
 * "12/500" counter. The limit is read with the field; the counter itself is
 * for the eye only (it would be read out on every keystroke otherwise). Also
 * the signed-out sign-up form's, on an invite-only event.
 */
export function AttendanceNoteField({
  value,
  onChange,
  rows = 3,
  question,
}: {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  /** `event.requestQuestion` (OSO-1340): asked as the field's label, the answer still optional. */
  question?: string | null;
}) {
  const t = useT(m);
  const id = useId();
  const limitId = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block whitespace-pre-line break-words text-sm font-medium text-foreground">
        {question ? t.questionLabel(question) : t.noteLabel}
      </label>
      <Textarea
        id={id}
        value={value}
        maxLength={ATTENDANCE_NOTE_MAX}
        rows={rows}
        aria-describedby={limitId}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="flex justify-between gap-3 text-xs text-muted-foreground">
        <span id={limitId}>{t.noteLimit(ATTENDANCE_NOTE_MAX)}</span>
        <span aria-hidden="true">{t.noteCount(value.length, ATTENDANCE_NOTE_MAX)}</span>
      </p>
    </div>
  );
}
