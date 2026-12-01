import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";
import DurationSequencer from "./vitest.sequencer";

export default defineConfig({
  plugins: [react()],
  test: {
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    // Above the 3s a findBy may now wait (vitest.setup.ts), several times over.
    testTimeout: 15_000,
    // `--shard` by measured time, not by path hash: see vitest.sequencer.ts.
    sequence: { sequencer: DurationSequencer },
    /**
     * TWO ENVIRONMENTS. jsdom costs ~0.9s to set up per file on a CI runner,
     * and a `.test.ts` file is mostly logic that never touches a DOM: in plain
     * Node the 77 such files ran in 27s instead of 55s (2026-10-30, two
     * workers). A `.test.ts` that does need one says so in its first line,
     * `// @vitest-environment jsdom` (14 do: the API clients' blob handling,
     * the native bridge, caret geometry, the URL hash). Every `.test.tsx`
     * renders, and stays on jsdom.
     */
    projects: [
      {
        extends: true,
        test: { name: "dom", environment: "jsdom", include: ["**/*.test.tsx"] },
      },
      {
        extends: true,
        test: { name: "node", environment: "node", include: ["**/*.test.ts"] },
      },
    ],
    // e2e/ holds Playwright specs (`pnpm test:e2e`). Vitest can only fail on
    // importing @playwright/test, which made a green run look like 11 failures.
    // `e2e-port/**` is Playwright too — it arrived after this line was
    // written (commit c430ad6) and vitest collected it, which made every
    // `pnpm test` and every CI `test:coverage` red with "Playwright Test did
    // not expect test() to be called here". Both suites are excluded by the
    // same rule now rather than by name-matching one of them.
    exclude: ["node_modules/**", "e2e/**", "e2e-port/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "json-summary"],
      // `include` alone reports every matching source file, not just ones a
      // test happened to import — otherwise an entirely-untested page just
      // doesn't appear in the table instead of showing as 0% (the old `all`
      // option this used to need was removed in this vitest version).
      include: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}", "experiments/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/__tests__/**",
        "**/*.d.ts",
        // Data, not logic: a plural function nobody renders in a test is not a
        // coverage gap, and there are hundreds of them.
        "lib/i18n/messages/**",
        // An experiment's messages module is the same kind of data.
        "experiments/**/messages.{ts,tsx}",
        "app/**/layout.tsx",
      ],
      // A floor, not a target — set just under the real numbers on 2026-08-24
      // (37.97 / 33.77 / 32.46 / 39.14) so coverage can only go up. Raise these
      // when it does; the point is that a change can't quietly lower it. The
      // previous floor was the 2026-08-13 one (19/15/15/19), and the frontend
      // migration had since taken the real figures to nearly double it — a
      // floor that far below catches nothing.
      //
      // EACH FLOOR SITS 0.5–1.0pp BELOW THE MEASUREMENT, which is the headroom
      // the 2026-08-13 baseline used. Tighter than that and an unrelated PR
      // merging after this one — deleting a well-covered file, adding an
      // uncovered one — trips a gate that has caught nothing. That is why two
      // of these are halves: 39 against a measured 39.14 left 0.14pp, about
      // thirty lines, and was a tripwire rather than a floor.
      // `pnpm test:coverage` enforces them, and CI runs that rather than
      // `pnpm test`.
      thresholds: {
        statements: 37,
        branches: 33,
        functions: 31.5,
        lines: 38.5,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
});
