import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { pluginRoot, statIfExists } from "../storage/files";
import { collectSetProperties, hasProperty, unguardedReads } from "./styles";

describe("source/styles", () => {
  it.live(
    "every unguarded var(--name) read in browser/ and bundled packages/ is set somewhere",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const roots = [
          pathService.join(root, "browser"),
          pathService.join(root, "packages"),
        ];

        const sources: Array<{
          readonly kind: "css" | "js";
          readonly rel: string;
          readonly text: string;
          readonly includePrefixes: boolean;
        }> = [];

        for (const base of roots) {
          const isPackages = base.endsWith("packages");
          const rels = (yield* fs.glob("**/*.{css,js}", { root: base })).sort();
          for (const rel of rels) {
            const fullPath = pathService.join(base, rel);
            if ((yield* statIfExists(fullPath))?.type !== "File") continue;
            const text = yield* fs.readFileString(fullPath);
            sources.push({
              kind: rel.endsWith(".css") ? "css" : "js",
              rel: pathService.relative(root, fullPath),
              text,
              includePrefixes: isPackages,
            });
          }
        }

        assert.isAbove(sources.length, 20);
        const browserProps = collectSetProperties(
          sources.filter((s) => !s.includePrefixes),
          false,
        );
        const packageProps = collectSetProperties(
          sources.filter((s) => s.includePrefixes),
          true,
        );
        const isSet = (name: string) =>
          hasProperty(browserProps, name) || hasProperty(packageProps, name);

        const unset: Array<string> = [];
        for (const src of sources) {
          if (src.kind !== "css" || src.rel.split("/").includes("vendor")) continue;
          for (const { name, row } of unguardedReads(src.text, isSet)) {
            unset.push(`${src.rel}:${row} reads ${name}`);
          }
        }
        assert.deepStrictEqual(unset, []);
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
