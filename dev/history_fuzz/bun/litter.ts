/**
 * How often a watch that ends leaves its own look behind: `lookUnlessHeard` in
 * `server/serving/page-inputs.ts` writes a `.leaf-*` file and removes it, and a feed that
 * ends between the two leaves it. Each of 200 feeds, on a folder of its own, ends within
 * 12 ms of its first look, as a server's does when the page stops being served then.
 *
 *   bun --tsconfig-override=server/vendor/tsconfig.json dev/history_fuzz/bun/litter.ts
 */
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { openWatchFeed } from "../../../server/serving/page-inputs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "litter-"));
let left = 0;
for (let n = 0; n < 200; n += 20) {
  await Effect.runPromise(
    Effect.forEach(
      Array.from({ length: 20 }, (_, i) => path.join(root, `${n + i}`)),
      (dir) =>
        Effect.gen(function* () {
          fs.mkdirSync(dir);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* openWatchFeed({ pageDirs: [dir] });
              const until = performance.now() + 995 + Math.random() * 12;
              yield* Effect.sleep(990);
              while (performance.now() < until) yield* Effect.sleep(0);
            }),
          );
          yield* Effect.sleep(100);
          left += fs.readdirSync(dir).filter((name) => name.startsWith(".leaf-")).length;
        }),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.provide(BunServices.layer)) as Effect.Effect<void>,
  );
}
fs.rmSync(root, { recursive: true });
console.log(`${left} of 200 watches left a file`);
