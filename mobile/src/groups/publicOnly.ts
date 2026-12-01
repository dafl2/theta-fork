/**
 * KUN OFFENTLIGE ON THE WIRE (OSO-1430): `public=true` when the switch is on,
 * and no `public` at all when it is off. The server takes only the literal
 * `true`; a `public=false` is never sent. Spread into the query of the
 * directory, its count and Nærmest (`hooks.ts`, `api.ts`). Its own file, with
 * no imports, so `scripts/check-groups.cjs` can load it.
 */
export function publicParam(on: boolean): { public?: "true" } {
  return on ? { public: "true" } : {};
}
