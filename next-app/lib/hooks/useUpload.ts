"use client";

import { useMutation } from "@tanstack/react-query";
import { uploadFile } from "../api/uploads";
import type { UploadScope } from "@theta/api-client";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/lib";

/**
 * Upload one file with its scope declared (§1.11).
 *
 * `type: "avatar" | "composer"` is gone: it described what the UPLOADER was
 * doing, and the server needed to know who may READ the result. `scope` is the
 * second question, and it is the one an ACL can be built from.
 */
export function useUpload() {
  const t = useT(m);
  return useMutation({
    mutationFn: ({ file, scope, squareAt }: { file: File; scope: UploadScope; squareAt?: number }) =>
      uploadFile(file, { scope, squareAt, fallbackMessage: t.uploadFileFailed }),
  });
}
