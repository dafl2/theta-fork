import { type HTMLAttributes } from "react";
import { cn } from "./cn";

const TONE = {
  success: "bg-success-muted text-success-muted-foreground",
  warning: "bg-warning-muted text-warning-muted-foreground",
  destructive: "bg-destructive-muted text-destructive-muted-foreground",
} as const;

export interface NoticeProps extends HTMLAttributes<HTMLParagraphElement> {
  tone: keyof typeof TONE;
}

/**
 * A SENTENCE THAT CARRIES A STATE ("Anmeldelsen er allerede behandlet."), in
 * the pale ground and ink of a `Badge` of the same tone: green or amber text
 * alone on the page was 3.2:1. A word or two is a `Badge`; a sentence reads
 * better in a box than in a pill. Under Høj kontrast the ground gets an edge
 * in its ink (globals.css), as a badge's does.
 */
export function Notice({ tone, className, ...props }: NoticeProps) {
  return <p className={cn("rounded-lg px-3 py-2 text-sm", TONE[tone], className)} {...props} />;
}
