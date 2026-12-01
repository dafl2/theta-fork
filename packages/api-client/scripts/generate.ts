import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";
import ts from "typescript";

/**
 * Regenerates `src/schema.d.ts` from `backend/openapi.json`.
 *
 *     pnpm generate      # rewrite it
 *     pnpm check         # rewrite it, fail on a diff, then typecheck (§3.5)
 *
 * The generated file is NEVER hand-edited. If a type is wrong, the Zod schema
 * in `backend/src/schemas/` is wrong, and that is the only place to fix it —
 * which is the entire point of the pipeline.
 *
 * WHY THIS IS A SCRIPT AND NOT THE `openapi-typescript` CLI
 * Branded ids (§3.4). The spec rejected prefixed opaque ids (`grp_1487`)
 * because they tax every psql session and every curl, but kept the half of the
 * argument that was worth keeping: swapping a post id for a group id should
 * not compile. `backend/src/schemas/common.ts` marks every id field with
 * `x-theta-entity`, and the `transform` hook below — reachable only through
 * the Node API — maps those to `EntityId<"post">` / `EntityId<"group">`.
 * Nothing changes on the wire: they are plain JSON numbers.
 */

const openapiPath = fileURLToPath(
  new URL("../../../backend/openapi.json", import.meta.url),
);
const outPath = fileURLToPath(new URL("../src/schema.d.ts", import.meta.url));

/**
 * `number & {__entity}` rather than a string-prefixed id: the brand exists
 * only in the type system, so `EntityId<"group">` IS a number at runtime and
 * survives JSON.stringify, a URL segment and a React key untouched.
 */
const BRAND = `
/**
 * A numeric id that knows what it identifies. Produced from \`x-theta-entity\`
 * in the OpenAPI document; erased entirely at runtime.
 *
 * \`\`\`ts
 * declare const groupId: EntityId<"group">;
 * getPost(groupId);   // Argument of type 'EntityId<"group">' is not
 *                     // assignable to parameter of type 'EntityId<"post">'.
 * \`\`\`
 */
export type EntityId<E extends string> = number & { readonly __entity: E };
`;

const ast = await openapiTS(new URL(`file://${openapiPath}`), {
  inject: BRAND,
  transform(schemaObject) {
    const entity = (schemaObject as { "x-theta-entity"?: unknown })[
      "x-theta-entity"
    ];
    if (typeof entity !== "string") return undefined;
    return ts.factory.createTypeReferenceNode("EntityId", [
      ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(entity)),
    ]);
  },
});

const banner = `/**
 * GENERATED FILE — DO NOT EDIT.
 *
 * Produced by \`pnpm --filter @theta/api-client generate\` from
 * backend/openapi.json. CI regenerates it and fails on a diff, so an edit here
 * is reverted by the next build rather than shipped.
 */

`;

await writeFile(outPath, banner + astToString(ast), "utf8");
