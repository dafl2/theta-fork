"use client";

import { useState } from "react";
import type { NewsPrefs, NewsSource } from "@theta/api-client";
import { Button, Checkbox, Select } from "@/components/ui";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import locations from "@/lib/data/locations.json";
import { lookupLocation } from "@/lib/locations";
import { useSaveNewsPrefs } from "@/experiments/news/useNews";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import m from "@/experiments/news/messages";

/**
 * What a reader can choose as "where I live": the 99 kommuner of the vendored
 * dataset, plus Grønland, which the dataset does not have and the backend
 * takes as `land:gl` (OSO-1075).
 */
const GREENLAND = "land:gl";
const AREAS = [...Object.keys(locations).filter((token) => token.startsWith("kommune:")), GREENLAND];

/** "Silkeborg" for `kommune:0740`: the bare name, as a chip wants it. */
export function areaName(token: string, greenland: string): string {
  return token === GREENLAND ? greenland : (lookupLocation(token)?.navn ?? token);
}

/**
 * THE NYHEDER TAB'S SETTINGS: Mine kommuner, and every outlet on or off.
 *
 * A DRAFT, SAVED WHOLE. `PUT /news/prefs` replaces both lists, so the dialog
 * edits copies and "Gem" sends them; "Annullér" (or Escape) throws the draft
 * away. The chips come back in the answer, because which kommuner share one
 * chip is the server's table.
 *
 * THE OUTLETS IN THREE GROUPS by what the server says each one is: the
 * national press, the police (districts, Rigspolitiet and NSK), and the local
 * press (DR's regions, the TV 2 stations, KNR and Sermitsiaq). Every outlet is
 * listed, not only the ones covering the reader's kommuner: a list that
 * changed with the kommuner above it would rearrange itself mid-edit.
 */
export function NewsSettingsDialog({
  prefs,
  sources,
  onClose,
}: {
  prefs: NewsPrefs;
  sources: NewsSource[];
  onClose: () => void;
}) {
  const t = useT(m);
  const tc = useT(common);
  const save = useSaveNewsPrefs();
  // The prefs as the dialog opened: the draft starts from them, and "Gem"
  // sends the difference from them (below), whatever has been saved since.
  const [opened] = useState(prefs);
  const [kommuner, setKommuner] = useState(opened.kommuner);
  const [muted, setMuted] = useState(opened.mutedSourceIds);
  const name = (token: string) => areaName(token, t.greenland);

  const addable = AREAS.filter((token) => !kommuner.includes(token)).sort((a, b) =>
    name(a).localeCompare(name(b), "da"),
  );
  const groups: [string, NewsSource[]][] = [
    [t.national, sources.filter((s) => s.kind === "press" && s.coverage === "national")],
    [t.police, sources.filter((s) => s.kind === "police")],
    [t.local, sources.filter((s) => s.kind === "press" && s.coverage === "local")],
  ];

  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{t.settingsTitle}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-6">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-foreground">{t.myKommuner}</h3>
          <p className="text-xs text-muted-foreground">{t.myKommunerHint}</p>
          {kommuner.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.noKommuner}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {kommuner.map((token) => (
                <li
                  key={token}
                  className="flex items-center gap-1 rounded-full border border-border bg-surface-2 pl-3 pr-1 py-0.5 text-sm text-foreground"
                >
                  {name(token)}
                  <button
                    type="button"
                    aria-label={t.removeKommune(name(token))}
                    onClick={() => setKommuner(kommuner.filter((k) => k !== token))}
                    className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* A native select: 100 names, and the platform's own picker (with
              type-to-jump) on every phone and computer. */}
          <Select
            aria-label={t.addKommune}
            value=""
            onChange={(e) => e.target.value && setKommuner([...kommuner, e.target.value])}
          >
            <option value="">{t.addKommune} …</option>
            {addable.map((token) => (
              <option key={token} value={token}>
                {name(token)}
              </option>
            ))}
          </Select>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">{t.outlets}</h3>
          {groups.map(([label, list]) =>
            list.length === 0 ? null : (
              <fieldset key={label} className="space-y-1.5">
                <legend className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {label}
                </legend>
                {list.map((source) => (
                  <Checkbox
                    key={source.id}
                    label={source.name}
                    checked={!muted.includes(source.id)}
                    onChange={(e) =>
                      setMuted(e.target.checked ? muted.filter((id) => id !== source.id) : [...muted, source.id])
                    }
                  />
                ))}
              </fieldset>
            ),
          )}
        </section>

        {save.isError && (
          <p role="alert" className="text-sm text-destructive">
            {tc.somethingWentWrongTryAgain}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {tc.cancel}
        </Button>
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate(
              (current) => ({
                kommuner,
                // The outlets as this dialog's CHANGES to the freshest list, so
                // a "Færre fra" still saving when it opened is kept.
                mutedSourceIds: [
                  ...current.mutedSourceIds.filter((id) => muted.includes(id) || !opened.mutedSourceIds.includes(id)),
                  ...muted.filter((id) => !current.mutedSourceIds.includes(id)),
                ],
              }),
              { onSuccess: onClose },
            )
          }
        >
          {save.isPending ? tc.saving : tc.save}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
