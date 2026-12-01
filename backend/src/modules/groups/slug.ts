/**
 * A URL slug for a Danish group name — ONE definition, for both surfaces.
 *
 * `Slug.for` in the plugin; reimplemented because the Rails helper is not
 * coming with us. Danish letters are transliterated the way Danes write them
 * in URLs (æ->ae, ø->oe, å->aa) rather than stripped, so "Nørrebro" is
 * `noerrebro` and not `nrrebro`.
 *
 * NEVER ALL DIGITS. `/groups/{ref}` takes an id OR a slug in one path segment
 * (spec D8), so a group called "2026" would produce the slug `2026` and an
 * ambiguous URL. The database refuses that outright
 * (`groups_slug_not_numeric`, drizzle/0012); this is what stops a member
 * meeting the constraint as a 500. A prefix rather than a suffix, so the
 * digits stay legible: "2026" -> `gruppe-2026`.
 *
 * It lived in `src/routes/groups.ts` and was exported from there so that
 * `POST /api/v1/groups` could reuse it. A route module is not a place another
 * route module should import from — importing it drags a whole route table in
 * for one pure function — so it moved here, which is where the rest of the
 * group domain's pure logic already is (`access.ts`, `ref.ts`). Step 4 deleted
 * that route module and with it the re-export; this file is the only
 * definition now, and `test/groups-access.test.ts` imports it directly.
 */
export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replaceAll("æ", "ae")
    .replaceAll("ø", "oe")
    .replaceAll("å", "aa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  if (base === "") return "gruppe";
  return /^\d+$/.test(base) ? `gruppe-${base}`.slice(0, 60) : base;
}
