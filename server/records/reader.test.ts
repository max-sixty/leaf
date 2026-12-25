/**
 * Reader snapshots replace `reader@1.json` atomically and validate at ingress
 * (`server/records/reader.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Duration, Effect, FileSystem } from "effect";
import { TestClock } from "effect/testing";
import { RefusedError } from "../platform/refusals";
import { observeReader, readReader, viewedAt } from "./reader";

// A Chrome user agent, as `navigator.userAgent` reports it.
const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" +
  " (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";

const snapshot = (
  overrides: {
    readonly width?: number;
    readonly height?: number;
    readonly color_scheme?: string;
    readonly user_agent?: unknown;
  } = {},
): Record<string, unknown> => ({
  viewport: {
    width: overrides.width ?? 900,
    height: overrides.height ?? 700,
  },
  color_scheme: overrides.color_scheme ?? "light",
  user_agent: "user_agent" in overrides ? overrides.user_agent : CHROME,
});

describe("records/reader", () => {
  it.effect(
    "replaces reader snapshot atomically and updates viewed_at",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-reader-" });
        const instant = 1_760_000_000;
        yield* TestClock.adjust(Duration.seconds(instant));

        assert.isNull(yield* readReader(dir));
        assert.isNull(yield* viewedAt(dir));

        yield* observeReader(dir, snapshot({ width: 900, height: 700 }));
        const first = yield* readReader(dir);
        assert.deepStrictEqual(first, {
          viewport: { width: 900, height: 700 },
          color_scheme: "light",
          user_agent: CHROME,
          viewed: instant,
        });
        assert.strictEqual(yield* viewedAt(dir), instant);

        yield* TestClock.adjust(Duration.seconds(30));
        yield* observeReader(
          dir,
          snapshot({
            width: 1440,
            height: 900,
            color_scheme: "dark",
            user_agent: "Firefox/160",
          }),
        );
        const second = yield* readReader(dir);
        assert.deepStrictEqual(second, {
          viewport: { width: 1440, height: 900 },
          color_scheme: "dark",
          user_agent: "Firefox/160",
          viewed: instant + 30,
        });
        assert.strictEqual(yield* viewedAt(dir), instant + 30);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.effect("refuses invalid reader snapshots at ingress", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-reader-invalid-" });

      const alterations: ReadonlyArray<Readonly<Record<string, unknown>>> = [
        { viewport: { width: 0, height: 700 } },
        { viewport: { width: 900, height: -1 } },
        { viewport: { width: 900 } },
        { color_scheme: "sepia" },
        { user_agent: 42 },
        { viewed: 123.0 },
        { webdriver: false },
      ];

      for (const alteration of alterations) {
        const err = yield* Effect.flip(
          observeReader(dir, { ...snapshot(), ...alteration }),
        );
        assert.instanceOf(err, RefusedError);
        assert.include(err.reason, "invalid reader snapshot");
      }

      assert.isNull(yield* readReader(dir));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
