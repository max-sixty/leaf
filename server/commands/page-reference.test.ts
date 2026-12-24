import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { LAYER_FILE } from "../source/layer";
import { KERNEL_PROTOCOL, type RegistryObject } from "../source/registry";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { collectStreamText, getMainTs, runMainCli } from "./cli-test-helpers";

const runProcess = (
  cmd: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
  },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(cmd, args, {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options?.env !== undefined ? { env: options.env, extendEnv: true } : {}),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }),
    );
    const [stdout, stderr, status] = yield* Effect.all(
      [
        collectStreamText(handle.stdout),
        collectStreamText(handle.stderr),
        handle.exitStatus,
      ],
      { concurrency: "unbounded" },
    );
    const exitCode = status._tag === "Exited" ? Number(status.code) : -1;
    return { exitCode, stdout, stderr };
  });

describe("commands/page-reference (production main.ts CLI, refusals, and EPIPE)", () => {
  it.live(
    "runs `server/main.ts page reference` end-to-end: valid PAGE & PAGE/index.html, --help, usage error, structured refusals, and quiet EPIPE",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const mainTs = yield* getMainTs;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-cli-" });
        const pageDir = pathService.join(tmp, "demo");
        yield* fs.makeDirectory(pageDir);
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["reading", "diff", "monitoring"],
          }),
        );

        // Success via PAGE directory
        const okDir = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(okDir.exitCode, 0, okDir.stderr);
        assert.strictEqual(okDir.stderr, "");
        const parsed = JSON.parse(okDir.stdout.trim()) as RegistryObject;
        assert.isDefined(parsed["lf-diff"]);
        assert.isDefined(parsed["lf-options"]);
        assert.deepStrictEqual(parsed["$layer"], {
          packages: ["reading", "diff", "monitoring"],
        });
        assert.isDefined(
          ((parsed["$data"] as RegistryObject)["contracts"] as RegistryObject)[
            "unified-diff"
          ],
        );
        const instructions = parsed["$instructions"] as Record<
          string,
          Record<string, string>
        >;
        assert.deepStrictEqual(Object.keys(instructions), ["author", "coordinator"]);
        assert.deepStrictEqual(Object.keys(instructions["author"]!), [
          "reading",
          "diff",
          "monitoring",
        ]);

        // Success via PAGE/index.html
        const okHtml = yield* runMainCli([
          "page",
          "reference",
          pathService.join(pageDir, "index.html"),
        ]);
        assert.strictEqual(okHtml.exitCode, 0, okHtml.stderr);
        assert.strictEqual(okHtml.stdout, okDir.stdout);

        // Piped to `head -c 64` (triggers EPIPE on >100KB output) exits 0 quietly
        const pipeCmd = `set -o pipefail; ${JSON.stringify(process.execPath)} --no-install ${JSON.stringify(mainTs)} page reference ${JSON.stringify(pageDir)} | head -c 64`;
        const piped = yield* runProcess("bash", ["-c", pipeCmd], { cwd: root });
        assert.strictEqual(piped.exitCode, 0, piped.stderr);
        assert.strictEqual(piped.stderr, "");
        assert.isTrue(piped.stdout.startsWith('{"$public-modules":'));

        // --help prints plain text ending with the RESULT schema
        const help = yield* runMainCli(["page", "reference", "--help"]);
        assert.strictEqual(help.exitCode, 0, help.stderr);
        assert.include(help.stdout, "Print the elements a page may use");
        assert.include(help.stdout, "\nRESULT\n");
        assert.include(help.stdout, "  $layer: object");
        assert.include(help.stdout, "  $instructions: {[key]: {[key]: string}}");
        assert.include(help.stdout, "  $modules: {[key]: string}");
        assert.include(help.stdout, "  $data: object");

        // Usage error -> exit 2, JSON refusal on stdout (silent stderr when merged via LEAF_STDERR_APART=0)
        const usageErr = yield* runMainCli(["page", "reference", "--bogus", pageDir], {
          env: { LEAF_STDERR_APART: "0" },
        });
        assert.strictEqual(usageErr.exitCode, 2);
        assert.strictEqual(usageErr.stderr, "");
        const usageJson = JSON.parse(usageErr.stdout.trim()) as Record<string, unknown>;
        assert.include(String(usageJson["error"]), "--bogus");
        assert.isString(usageJson["usage"]);

        // Invalid page/registry.json -> exit 1, refusal JSON with findings on stdout + human line on stderr when LEAF_STDERR_APART=1
        yield* fs.makeDirectory(pathService.join(pageDir, "page"));
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "registry.json"),
          JSON.stringify({
            "lf-bad": { description: "Bad.", attributes: { type: "wrong" } },
          }),
        );
        const badDecl = yield* runMainCli(["page", "reference", pageDir], {
          env: { LEAF_STDERR_APART: "1" },
        });
        assert.strictEqual(badDecl.exitCode, 1);
        assert.include(badDecl.stderr, "leaf: ");
        const badDeclJson = JSON.parse(badDecl.stdout.trim()) as {
          error: string;
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(badDeclJson.findings.length, 1);
        assert.strictEqual(badDeclJson.findings[0]!["code"], "attributes-schema");
        assert.strictEqual(badDeclJson.findings[0]!["at"], "<lf-bad>");
        assert.isUndefined(badDeclJson.findings[0]!["text"]);

        // Duplicate package in layer.json -> exit 1 on stdout
        yield* fs.remove(pathService.join(pageDir, "page", "registry.json"));
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["reading", "reading"],
          }),
        );
        const dupRes = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(dupRes.exitCode, 1);
        const dupJson = JSON.parse(dupRes.stdout.trim()) as {
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(dupJson.findings[0]!["code"], "layer-unavailable");

        // Missing layer.json -> exit 1 on stdout
        yield* fs.remove(pathService.join(pageDir, LAYER_FILE));
        const noLayer = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(noLayer.exitCode, 1);
        const noLayerJson = JSON.parse(noLayer.stdout.trim()) as Record<
          string,
          unknown
        >;
        assert.include(String(noLayerJson["error"]), `no ${LAYER_FILE}`);

        // Newer protocol -> exit 1 on stdout with newer-layer finding
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL + 5}`, packages: [] }),
        );
        const newer = yield* runMainCli(["page", "reference", pageDir]);
        assert.strictEqual(newer.exitCode, 1);
        const newerJson = JSON.parse(newer.stdout.trim()) as {
          error: string;
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(newerJson.findings[0]!["code"], "newer-layer");
        assert.include(newerJson.error, "Use a newer Leaf");

        // Uninitialized directory -> exit 1 on stdout
        const uninit = pathService.join(tmp, "uninit");
        yield* fs.makeDirectory(uninit);
        const uninitRes = yield* runMainCli(["page", "reference", uninit]);
        assert.strictEqual(uninitRes.exitCode, 1);
        assert.include(
          String(
            (JSON.parse(uninitRes.stdout.trim()) as Record<string, unknown>)["error"],
          ),
          "is not an initialized page",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    60_000,
  );
});
