"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { isThetaError } from "@theta/api-client";
import { requestAccountCode } from "@/lib/api/session";
import { Input } from "./ui/Input";
import { Button } from "./ui/Button";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cAccountCode";

/**
 * THE OWNER'S PROOF FOR AN ACCOUNT WITH NO PASSWORD (OSO-1081): "Send kode"
 * mails a code to the account's own address (`POST /me/account-code`), then
 * the field for it and "Send igen". Choosing a first password, deleting the
 * account and changing its address each take it in place of the password,
 * and the one act a code is sent with spends it.
 */
export function AccountCodeField({
  id,
  email,
  intro,
  sendLabel,
  value,
  onChange,
  onSent,
}: {
  id: string;
  /** The account's current address, where the code goes. */
  email: string;
  /** Said before the first code is sent. */
  intro: string;
  /** "Send kode" unless the dialog already has a button by that name. */
  sendLabel?: string;
  value: string;
  onChange: (code: string) => void;
  /** A new code is out: whatever the dialog said about the old one is old news. */
  onSent?: () => void;
}) {
  const t = useT(m);
  const [sent, setSent] = useState(false);
  const ask = useMutation({
    mutationFn: requestAccountCode,
    onSuccess: () => {
      setSent(true);
      onChange("");
      onSent?.();
    },
  });
  const failed = ask.isError
    ? isThetaError(ask.error)
      ? ask.error.message
      : t.sendFailed
    : null;

  return (
    <div>
      {sent ? (
        <>
          <p className="text-sm text-muted-foreground mb-2">{t.codeSent(email)}</p>
          <label htmlFor={id} className="block text-sm font-medium text-foreground mb-1">
            {t.code}
          </label>
          <Input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={32}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="tracking-[0.3em] text-center"
          />
          <button
            type="button"
            onClick={() => ask.mutate()}
            disabled={ask.isPending}
            className="mt-2 text-sm text-primary hover:underline disabled:opacity-50"
          >
            {ask.isPending ? t.sending : t.sendAgain}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground mb-2">{intro}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => ask.mutate()} disabled={ask.isPending}>
            {ask.isPending ? t.sending : (sendLabel ?? t.sendCode)}
          </Button>
        </>
      )}
      {failed && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {failed}
        </p>
      )}
    </div>
  );
}
