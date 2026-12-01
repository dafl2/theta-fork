import { useState } from "react";

import { COVER_ASPECT } from "../../../../next-app/lib/coverAspect";
import { useApi } from "../../dm/hooks";
import type { LocalFile } from "../../dm/transport";
import { CropModal, pickForCrop, type CropSource } from "../../ui/CropModal";
import { useToast } from "../../ui/Toast";
import { useT } from "../../i18n";
import m from "../../i18n/messages/adminSettings";
import { useUpdateGroup } from "./hooks";

/**
 * "SKIFT COVER" FOR A GROUP, the web's GroupHeader's: the library, the 3:1
 * crop with its square, an upload scoped to the group, then one PATCH. The
 * cropped file is `preview` while it goes; a failure says so (the web keeps
 * quiet). Gruppeindstillinger's row and the group page's cover (OSO-1573)
 * both open it; `modal` goes in the screen. `ref`: the group's canonical
 * slug (`useUpdateGroup`).
 */
export function useGroupCover(group: { id: number; name: string }, ref: string) {
  const api = useApi();
  const toast = useToast();
  const tm = useT(m);
  const update = useUpdateGroup(ref);
  const [crop, setCrop] = useState<CropSource | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const save = async (file: LocalFile, squareAt?: number) => {
    setPreview(file.uri);
    try {
      const up = await api.uploadCover(file, { type: "cover", id: group.id }, squareAt);
      await update({ coverImageUploadId: up.id });
      toast(tm.coverUpdated);
    } catch {
      toast(tm.coverFailed);
    } finally {
      setPreview(null);
    }
  };

  const modal = (
    <CropModal
      source={crop}
      aspect={COVER_ASPECT}
      square={{ name: group.name }}
      onCancel={() => setCrop(null)}
      onCrop={(file, squareAt) => {
        setCrop(null);
        void save(file, squareAt);
      }}
    />
  );
  return { preview, pick: () => void pickForCrop().then(setCrop, () => toast(tm.imageOpenFailed)), modal };
}
