import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * The build block of `GET /api/v1/meta` — what `next-app/app/om/page.tsx`
 * renders on the "Om" page as "0.8.<commit>". It is fetched server-side with
 * `cache: "no-store"` and the page degrades to "ukendt" if the call fails, so
 * this must never throw. (It reached the same values through `GET /theta/info`
 * before Step 4 deleted that route.)
 *
 * WHERE THE VALUES COME FROM. The plugin read `THETA_BUILD_COMMIT` /
 * `THETA_BUILD_DATE` with a `build_info.json` fallback (info_controller.rb).
 * Both are kept: the deploy script sets the environment variables, and the
 * file is what a container image without them carries.
 *
 * FOR INTEGRATION: this is the one place outside `src/config.ts` that reads
 * `process.env`, which src/config.ts's header explicitly reserves to itself.
 * It is a local workaround, not a preference — `THETA_VERSION`,
 * `THETA_BUILD_COMMIT` and `THETA_BUILD_DATE` belong in the config schema, and
 * this file should take them from `config()` once they are declared there.
 * They are optional strings with no validation to do, so nothing is lost in
 * the meantime.
 */

/**
 * `GET /api/v1/meta`'s build block. The interface lived in
 * `modules/discovery/serialize.ts` — one of the compatibility serializers
 * Step 4 deleted — and is inlined here because `routes/v1/meta.ts` is now its
 * only reader.
 */
export interface PlatformInfoJson {
  version: string;
  commit: string | null;
  built_at: string | null;
}

const FALLBACK_VERSION = "0.8.0";

interface BuildInfoFile {
  version?: string;
  commit?: string;
  built_at?: string;
}

let cached: BuildInfoFile | null = null;

function buildInfoFile(): BuildInfoFile {
  if (cached) return cached;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // src/modules/discovery/ -> backend/
    const path = join(here, "..", "..", "..", "build_info.json");
    cached = JSON.parse(readFileSync(path, "utf8")) as BuildInfoFile;
  } catch {
    cached = {};
  }
  return cached;
}

export function platformInfo(): PlatformInfoJson {
  const file = buildInfoFile();
  return {
    version: process.env.THETA_VERSION || file.version || FALLBACK_VERSION,
    commit: process.env.THETA_BUILD_COMMIT || file.commit || null,
    built_at: process.env.THETA_BUILD_DATE || file.built_at || null,
  };
}
