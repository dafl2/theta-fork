"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { isThetaError } from "@theta/api-client";
import { deleteAccount } from "@/lib/api/session";
import { useAccountDeletionPreview } from "@/lib/hooks/useAccountDeletionPreview";
import { Dialog, DialogHeader, DialogTitle, DialogBody, DialogFooter } from "./ui/Dialog";
import { AccountCodeField } from "./AccountCodeField";
import { PasswordInput } from "./ui/PasswordInput";
import { Button } from "./ui/Button";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cDelete";
import { Loader } from "./ui/Loading";

/**
 * "Slet konto" — OSO-692. Immediate and final, so the dialog says exactly
 * what goes (from `GET /me/deletion-preview`), refuses up front when the
 * member is the only admin of a group or the last site admin, and asks for
 * the password the server will check anyway. A real dialog rather than
 * `window.confirm`, which the mobile WebView does not show.
 *
 * An account with NO password (`Me.hasPassword` false, OSO-1081: an event
 * sign-up's) confirms with a code mailed to its own address instead
 * (`AccountCodeField`), then the same delete button.
 */
export function DeleteAccountDialog({
  hasPassword,
  email,
  onClose,
}: {
  hasPassword: boolean;
  email: string;
  onClose: () => void;
}) {
  const t = useT(m);
  const router = useRouter();
  const queryClient = useQueryClient();
  const preview = useAccountDeletionPreview();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  const remove = useMutation({
    mutationFn: () =>
      deleteAccount(hasPassword ? { currentPassword: password } : { emailCode: code.trim() }, queryClient),
    onSuccess: () => {
      router.replace("/");
      router.refresh();
    },
  });

  const data = preview.data;
  const blocked = !!data && (data.soleAdminGroups.length > 0 || data.lastSiteAdmin);
  const proof = hasPassword ? password : code.trim();
  const canSubmit = !!data && !blocked && proof.length > 0 && !remove.isPending;

  const error = remove.error;
  const errorMessage = !error
    ? null
    : isThetaError(error, "validationFailed")
      ? (error.fields.find((f) => f.path.includes(hasPassword ? "currentPassword" : "emailCode"))
          ?.message ?? (hasPassword ? t.checkPassword : t.checkCode))
      : isThetaError(error)
        ? error.message
        : t.deleteFailed;

  return (
    <Dialog open onClose={onClose}>
      <DialogHeader onClose={onClose}>
        <DialogTitle>{t.title}</DialogTitle>
      </DialogHeader>

      <DialogBody className="space-y-4 text-sm text-foreground">
        {preview.isLoading && <Loader fill={false} className="py-6" />}
        {preview.isError && (
          <p className="text-destructive">{t.loadFailed}</p>
        )}

        {data && blocked && (
          <div className="px-4 py-3 rounded-control bg-destructive-muted border border-destructive/30 text-destructive-muted-foreground space-y-2">
            <p className="font-medium">{t.blocked}</p>
            {data.soleAdminGroups.length > 0 && (
              <>
                <p>
                  {t.soleAdmin}
                </p>
                <ul className="list-disc pl-5">
                  {data.soleAdminGroups.map((g) => (
                    <li key={g.id}>
                      <Link href={`/grupper/${g.slug}`} className="underline">
                        {g.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {data.lastSiteAdmin && (
              <p>{t.lastSiteAdmin}</p>
            )}
          </div>
        )}

        {data && !blocked && (
          <>
            <p className="font-medium">
              {t.immediate}
            </p>
            <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
              <li>
                {t.postsAndMessages(data.posts, data.messages)}
              </li>
              <li>
                {t.documentsAndEvents(data.documents, data.events)}
              </li>
              <li>{t.filesRemoved}</li>
            </ul>
            {hasPassword ? (
              <div>
                <label
                  htmlFor="delete-account-password"
                  className="block text-sm font-medium text-foreground mb-1"
                >
                  {t.confirmPassword}
                </label>
                <PasswordInput
                  id="delete-account-password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            ) : (
              <AccountCodeField
                id="delete-account-code"
                email={email}
                intro={t.codeIntro(email)}
                value={code}
                onChange={setCode}
                // A new code makes the old one's "wrong code" old news.
                onSent={() => remove.reset()}
              />
            )}
          </>
        )}

        {errorMessage && <p className="text-destructive">{errorMessage}</p>}
      </DialogBody>

      {/* "Annullér" is the ✕; a blocked deletion has nothing left to press. */}
      {!blocked && (
        <DialogFooter>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={!canSubmit}>
            {remove.isPending ? t.deleting : t.deleteMyAccount}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  );
}
