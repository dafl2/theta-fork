"use client";

import { use } from "react";
import ImportPage from "@/experiments/messenger-import/ImportPage";

/** The group chat's Messenger import (OSO-1016) — experiments/messenger-import. */
export default function MessengerImportRoute({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <ImportPage slug={slug} />;
}
