/**
 * Contract tests for `packages/inbox/scripts/start.ts`:
 * initializing and re-serving a persistent Decision Inbox page, refusing foreign pages,
 * and reporting usage on bad arguments.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { pluginRoot } from "../storage/files";
import {
  BUN_SCRIPT_FLAGS,
  type TempDirCtx,
  readJsonl,
  runProcess,
  withTempDir,
  writeFakeExe,
} from "./fleet-test-support";

const setupInbox = ({ fs, path, dir }: TempDirCtx) =>
  Effect.gen(function* () {
    const script = path.join(
      yield* pluginRoot(),
      "packages",
      "inbox",
      "scripts",
      "start.ts",
    );
    const callsPath = path.join(dir, "calls.jsonl");
    const binDir = path.join(dir, "bin");
    yield* fs.makeDirectory(binDir);
    const leafExe = yield* writeFakeExe(
      binDir,
      "leaf",
      `appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify(argv) + "\\n");
if (argv[0] === "page") {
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
        env: { HOME: dir, LEAF_BIN: leafExe },
        extendEnv: false,
      });
    return { start, readCalls: readJsonl<ReadonlyArray<string>>(callsPath) };
  });

describe("packages/inbox/scripts/start.ts", () => {
  it.live("starts an inbox once and re-serves it as it stands", () =>
    withTempDir("leaf-inbox-start-", (ctx) =>
      Effect.gen(function* () {
        const { start, readCalls } = yield* setupInbox(ctx);
        const page = ctx.path.join(
          ctx.dir,
          ".local",
          "state",
          "leaf",
          "pages",
          "inbox",
        );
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
      }),
    ),
  );

  it.live("refuses to overwrite a page without <lf-inbox>", () =>
    withTempDir("leaf-inbox-start-", (ctx) =>
      Effect.gen(function* () {
        const { start, readCalls } = yield* setupInbox(ctx);
        const other = ctx.path.join(ctx.dir, "other");
        const indexPath = ctx.path.join(other, "index.html");
        yield* ctx.fs.makeDirectory(other);
        yield* ctx.fs.writeFileString(indexPath, "<title>Mine</title>");

        const refused = yield* start("--page", "~/other");
        assert.strictEqual(refused.exitCode, 1);
        assert.include(refused.stderr, "does not contain `<lf-inbox>`");
        assert.strictEqual(
          yield* ctx.fs.readFileString(indexPath),
          "<title>Mine</title>",
        );
        assert.deepStrictEqual(yield* readCalls, []);
      }),
    ),
  );

  it.live("prints usage and exits 2 on invalid arguments", () =>
    withTempDir("leaf-inbox-start-", (ctx) =>
      Effect.gen(function* () {
        const { start, readCalls } = yield* setupInbox(ctx);
        for (const wrong of [
          ["--port", "x"],
          ["--layout", "x"],
          ["--x"],
          ["x"],
        ] as const) {
          const refused = yield* start(...wrong);
          assert.strictEqual(refused.exitCode, 2);
          assert.isTrue(
            refused.stderr.startsWith("usage: leaf package run inbox start.ts"),
            refused.stderr,
          );
        }
        assert.deepStrictEqual(yield* readCalls, []);
      }),
    ),
  );
});
