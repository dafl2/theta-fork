import { readFileSync } from "node:fs";
import path from "node:path";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * SHARDS BY TIME, NOT BY HASH (2026-10-30). vitest's own `--shard` sorts the
 * files by a hash of their path and cuts the list in equal counts, so the
 * heavy suites land wherever their names fall: on 2026-10-30 four of the five
 * slowest (grupper/opret 41s, EventComposer 19s, SideMenu 13s, PostCard 13s)
 * shared shard 3/4, which ran 5:02 while the others took 2:26–3:28.
 *
 * Here each file weighs what it took on CI (`test-durations.json`, from a
 * run's log) plus what setting up its environment costs, and the heaviest go
 * first, each to the lightest shard so far. Every shard computes the same
 * split from the same list, so they still cover the suite exactly once. A
 * file with no measurement weighs the median; refresh the JSON when the
 * shards drift apart again.
 */
const DURATIONS: Record<string, number> = JSON.parse(
  readFileSync(path.join(__dirname, "test-durations.json"), "utf8"),
);
const MEDIAN = (() => {
  const all = Object.values(DURATIONS).sort((a, b) => a - b);
  return all[Math.floor(all.length / 2)] ?? 0;
})();
/** Environment setup per file, which the logged durations leave out (vitest.config.ts). */
const SETUP_MS = { jsdom: 900, node: 100 } as const;

export default class DurationSequencer extends BaseSequencer {
  async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const root = this.ctx.config.root;
    const weighed = files
      .map((spec) => {
        const file = path.relative(root, spec.moduleId).split(path.sep).join("/");
        const env = spec.project.config.environment === "node" ? "node" : "jsdom";
        return { spec, file, weight: (DURATIONS[file] ?? MEDIAN) + SETUP_MS[env] };
      })
      // Heaviest first; the path breaks ties so every shard sorts alike.
      .sort((a, b) => b.weight - a.weight || (a.file < b.file ? -1 : 1));

    const load = new Array<number>(count).fill(0);
    const mine: TestSpecification[] = [];
    for (const { spec, weight } of weighed) {
      let lightest = 0;
      for (let i = 1; i < count; i++) if (load[i]! < load[lightest]!) lightest = i;
      load[lightest]! += weight;
      if (lightest === index - 1) mine.push(spec);
    }
    return mine;
  }
}
