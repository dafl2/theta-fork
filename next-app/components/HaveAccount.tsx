"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { loginHref } from "@/lib/loginHref";
import { useT } from "@/lib/i18n/client";
import auth from "@/lib/i18n/messages/auth";

/**
 * "Har du allerede en konto? Log ind" ABOVE an invitation's signup form, not
 * under it (OSO-1055): people with an account read the form first and thought
 * the invitation wanted a new one. "Log ind" comes back to `here`.
 */
export function HaveAccount({
  here,
  label,
  className = "mb-6",
}: {
  here: string;
  /** In place of "Har du allerede en konto?". */
  label?: string;
  className?: string;
}) {
  const a = useT(auth);
  return (
    <div className={`${className} flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2`}>
      <span className="text-sm text-foreground">{label ?? a.haveAccount}</span>
      <Button asChild size="sm" variant="outline" className="shrink-0">
        <Link href={loginHref(here)}>{a.signIn}</Link>
      </Button>
    </div>
  );
}
