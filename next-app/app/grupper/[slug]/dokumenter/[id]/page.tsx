"use client";

import { use, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { isThetaError } from "@theta/api-client";
import { getDocument } from "@/lib/api/documents";
import { useTitle } from "@/lib/hooks/useTitle";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import { ExtensionBadge, FolderIcon } from "@/components/DocumentBadge";
import { FileLink } from "@/components/FileLink";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Loader, useLoadGate } from "@/components/ui/Loading";
import {
  documentPath,
  formatDocumentDate,
  formatFileSize,
} from "@/lib/documents";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupDocuments";

/**
 * A DOCUMENT'S PERMANENT ADDRESS — OSO-612.
 *
 * What a document had until now was its `url`: a SIGNED media address with an
 * `exp` in it. Copy that into a post or a mail and it stops working at the
 * deadline, so there was no way to point anybody at a file in a group. The fix
 * is not a longer signature — a link that CARRIES its access works for anyone
 * it is forwarded to, including out of the group — but an address that carries
 * no access at all and asks every time.
 *
 * SO THIS PAGE ASKS. `GET /documents/{id}` applies the group's content rule to
 * whoever is looking: the document for a reader who may see it, and a `404` for
 * everybody else — the same answer a document that does not exist gets, so a
 * forwarded link never confirms that a private group holds this file.
 *
 * THE ID IS THE ADDRESS AND THE SLUG IS DECORATION. The slug is in the path so
 * that a link says where it goes and so the group layout above has something
 * to draw a header from; if it does not match the group the document is
 * actually in — a renamed group, a hand-edited link — the page replaces the
 * URL with the canonical one rather than drawing one group's header over
 * another group's file.
 */
export default function DocumentPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const locale = useLocale();
  const t = useT(m);
  const { slug, id } = use(params);
  const router = useRouter();
  const documentId = Number(id);

  const { data: doc, isLoading, error } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => getDocument(documentId),
    enabled: Number.isFinite(documentId),
    retry: false,
  });

  useTitle(doc ? doc.title : undefined);
  const gate = useLoadGate(!!doc, { once: true });

  const { status: copyStatus, copy } = useCopyToClipboard();

  useEffect(() => {
    if (doc && doc.group.slug !== slug) router.replace(documentPath(doc));
  }, [doc, slug, router]);

  /**
   * A 404 IS A REAL ANSWER, NOT A FAILURE (D7) — the same reading the group
   * layout above takes. "Findes ikke" is what a missing document gets and what
   * a document in a group you may not read gets, and offering to retry one of
   * them would tell the visitor which is which.
   */
  if (isThetaError(error, "notFound")) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center text-subtle-foreground">
        <p className="text-sm">{t.documentNotFound}</p>
        <p className="text-xs mt-1">
          {t.documentNotFoundHelp}
        </p>
      </div>
    );
  }

  if (isLoading || !doc || !gate.show) {
    return (
      <div className="max-w-2xl mx-auto">
        <Loader label={t.loadingDocument} />
      </div>
    );
  }

  const size = formatFileSize(doc.filesize, locale);

  return (
    <div className={`max-w-2xl mx-auto${gate.fade ? " animate-arrive" : ""}`}>
      <Card className="p-6">
        <div className="flex items-start gap-4">
          <ExtensionBadge extension={doc.extension ?? ""} size="lg" />
          <div className="min-w-0 flex-1">
            {/* h2: the group's name over it is the page's h1 (WCAG 1.3.1). */}
            <h2 className="text-lg font-semibold text-foreground break-words">
              {doc.title}
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground mt-1">
              {size && (
                <>
                  <span>{size}</span>
                  <span>&middot;</span>{/* i18n-ignore: a separator, not a word */}
                </>
              )}
              <span>{formatDocumentDate(doc.createdAt, locale)}</span>
              <span>&middot;</span>{/* i18n-ignore: a separator, not a word */}
              <span>{doc.uploadedBy?.name ?? t.unknown}</span>
              {doc.folder && (
                <>
                  <span>&middot;</span>{/* i18n-ignore: a separator, not a word */}
                  <span className="inline-flex items-center gap-1">
                    <FolderIcon size={12} />
                    {doc.folder.name}
                  </span>
                </>
              )}
            </div>
            {/* The FILENAME, which the title need not be any more (OSO-611):
                somebody who is about to download it should know what lands. */}
            <p className="text-xs text-subtle-foreground mt-1 break-all">
              {doc.filename}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mt-6">
          {/* `doc.url` is the SIGNED address, and it is fetched fresh with this
              page every time — which is exactly why it is safe here and not in
              a link somebody keeps. */}
          <Button asChild>
            <FileLink href={doc.url} name={doc.filename}>
              {t.openFile}
            </FileLink>
          </Button>
          <Button
            variant="secondary"
            onClick={() => void copy(window.location.href)}
          >
            {copyStatus === "copied"
              ? t.copiedBang
              : copyStatus === "failed"
                ? t.tryAgain
                : t.copyLink}
          </Button>
        </div>
      </Card>

      <p className="text-xs text-muted-foreground mt-3">
        <Link
          href={`/grupper/${doc.group.slug}/dokumenter`}
          className="hover:text-foreground transition-colors"
        >
          {t.allDocumentsIn(doc.group.name)}
        </Link>
      </p>
    </div>
  );
}
