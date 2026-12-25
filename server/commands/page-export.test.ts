import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { runMainCli } from "./cli-test-helpers";

const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const made = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-cli-" });
  const root = yield* fs.realPath(made);
  const env = {
    XDG_STATE_HOME: pathService.join(root, "state"),
    LEAF_STDERR_APART: "0",
  };
  const leaf = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
    const { exitCode, stderr, stdout } = yield* runMainCli(args, { env });
    assert.strictEqual(stderr, "");
    return { exitCode, answer: JSON.parse(stdout) };
  });
  return { at: (rel: string) => pathService.join(root, rel), fs, leaf };
});

describe("commands/page-export (page init, media and export)", () => {
  it.live(
    "`page init` says what is wrong with a symbolic link Leaf would write by",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        yield* leaf("page", "init", at("p"));
        yield* fs.symlink(at("elsewhere"), at("p/data"));
        const { answer, exitCode } = yield* leaf("page", "init", at("p"));
        assert.strictEqual(exitCode, 1);
        assert.strictEqual(
          answer.error,
          `${at("p/data")} is a symbolic link, and Leaf keeps the page's own files there;` +
            " put what it leads to in its place, or remove it",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page init PAGE/index.html` makes and keeps PAGE", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      const made = yield* leaf("page", "init", at("p/index.html"));
      assert.deepStrictEqual(made, {
        exitCode: 0,
        answer: { page: at("p"), packages: [] },
      });
      yield* fs.writeFileString(at("p/index.html"), "<p>x");
      assert.deepStrictEqual(yield* leaf("page", "init", at("p/index.html")), made);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
