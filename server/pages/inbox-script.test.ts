/** Contract tests for `packages/inbox/scripts/start.ts`. */
import { assert, describe } from "@effect/vitest";
import { Effect } from "effect";
import { runProcess } from "../commands/cli-test-helpers";
import { pluginRoot } from "../storage/files";
import {
  BUN_SCRIPT_FLAGS,
  type TempDirCtx,
  inTempDir,
  readExeArgvs,
  writeFakeExe,
} from "./fleet-test-helpers";

const setupInbox = ({ fs, path, dir }: TempDirCtx) =>
  Effect.gen(function* () {
    const script = path.join(
      yield* pluginRoot(),
      "packages",
      "inbox",
      "scripts",
      "start.ts",
    );
    const binDir = path.join(dir, "bin");
    yield* fs.makeDirectory(binDir);
    const leafExe = yield* writeFakeExe(
      binDir,
      "leaf",
      `if (argv[0] === "page") {
  const page = argv[argv.length - 1];
  mkdirSync(page, { recursive: true });
  writeFileSync(join(page, "layer.json"), "");
} else {
  console.log("served");
  process.exit(argv.includes("99") ? 4 : 0);
}`,
    );
    const start = (...args: ReadonlyArray<string>) =>
      runProcess(process.execPath, [...BUN_SCRIPT_FLAGS, script, ...args], {
        env: { HOME: dir, XDG_STATE_HOME: undefined, LEAF_BIN: leafExe },
      });
    return { start, readCalls: readExeArgvs(binDir, "leaf") };
  });

describe("packages/inbox/scripts/start.ts", () => {
  inTempDir("starts an inbox once and re-serves it as it stands", function* (ctx) {
    const { start, readCalls } = yield* setupInbox(ctx);
    const page = ctx.path.join(ctx.dir, ".local", "state", "leaf", "pages", "inbox");
    const serve = ["server", "start", page, "--lifetime", "persistent"];

    const first = yield* start("--layout", "split");
    assert.deepStrictEqual(
      [first.exitCode, first.stdout],
      [0, "served\n"],
      first.stderr,
    );
    const indexPath = ctx.path.join(page, "index.html");
    const written = yield* ctx.fs.readFileString(indexPath);
    assert.include(written, '<lf-inbox id="inbox" layout="split">');

    const again = yield* start("--port", "99", "--host", "box.local");
    assert.strictEqual(again.exitCode, 4);
    assert.strictEqual(yield* ctx.fs.readFileString(indexPath), written);
    assert.deepStrictEqual(yield* readCalls, [
      ["page", "init", "--package", "ui", "--package", "inbox", page],
      serve,
      ["page", "init", page],
      [...serve, "--port", "99", "--host", "box.local"],
    ]);
  });

  inTempDir("refuses to overwrite a page without <lf-inbox>", function* (ctx) {
    const { start, readCalls } = yield* setupInbox(ctx);
    const other = ctx.path.join(ctx.dir, "other");
    const indexPath = ctx.path.join(other, "index.html");
    yield* ctx.fs.makeDirectory(other);
    yield* ctx.fs.writeFileString(indexPath, "<title>Mine</title>");

    const refused = yield* start("--page", "~/other");
    assert.strictEqual(refused.exitCode, 1);
    assert.include(refused.stderr, "does not contain `<lf-inbox>`");
    assert.strictEqual(yield* ctx.fs.readFileString(indexPath), "<title>Mine</title>");
    assert.deepStrictEqual(yield* readCalls, []);
  });

  inTempDir("prints usage and exits 2 on invalid arguments", function* (ctx) {
    const { start, readCalls } = yield* setupInbox(ctx);
    for (const wrong of [["--port", "x"], ["--layout", "x"], ["--x"], ["x"]] as const) {
      const refused = yield* start(...wrong);
      assert.strictEqual(refused.exitCode, 2);
      assert.isTrue(
        refused.stderr.startsWith("usage: leaf package run inbox start.ts"),
        refused.stderr,
      );
    }
    assert.deepStrictEqual(yield* readCalls, []);
  });
});
