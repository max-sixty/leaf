import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { sealOf } from "../source/seal";
import { StateHome } from "../storage/state-home";
import { keepStateHomeReadme } from "./state-home-readme";

describe("pages/state-home-readme", () => {
  it.live("replaces only a README that Leaf wrote and nobody edited", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-readme-" });
      yield* Effect.gen(function* () {
        const { root } = yield* StateHome;
        yield* fs.makeDirectory(root, { recursive: true });
        const readme = pathService.join(root, "README.md");
        const keptAfter = Effect.fnUntraced(function* (text: string) {
          yield* fs.writeFileString(readme, text);
          yield* keepStateHomeReadme;
          return yield* fs.readFileString(readme);
        });

        yield* keepStateHomeReadme;
        const current = yield* fs.readFileString(readme);
        assert.include(current, "leaf page export");
        const { ino } = yield* fs.stat(readme);
        yield* keepStateHomeReadme;
        assert.deepStrictEqual((yield* fs.stat(readme)).ino, ino);

        const earlier = "# An earlier Leaf's words\n";
        assert.strictEqual(
          yield* keptAfter(earlier + sealOf("leaf-readme", earlier)),
          current,
        );
        for (const theirs of [`My note.\n${current}`, "My own notes\n", ""]) {
          assert.strictEqual(yield* keptAfter(theirs), theirs);
        }

        const linked = pathService.join(dir, "linked.md");
        yield* fs.writeFileString(linked, current.replace("# Leaf", "# Old Leaf"));
        for (const target of [linked, pathService.join(dir, "nowhere.md")]) {
          yield* fs.remove(readme);
          yield* fs.symlink(target, readme);
          yield* keepStateHomeReadme;
          assert.strictEqual(yield* fs.readLink(readme), target);
        }
        assert.include(yield* fs.readFileString(linked), "# Old Leaf");
        assert.isFalse(yield* fs.exists(pathService.join(dir, "nowhere.md")));
      }).pipe(
        Effect.provide(
          StateHome.layer.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: dir }),
              ),
            ),
          ),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
