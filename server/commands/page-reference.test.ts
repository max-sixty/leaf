import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { cmdReference, LAYER_FILE } from "../source/layer";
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

function assertJsonParity(actual: unknown, expected: unknown, label: string): void {
  assert.deepStrictEqual(actual, expected, `${label}: JSON values differ`);
  assert.strictEqual(
    JSON.stringify(actual),
    JSON.stringify(expected),
    `${label}: JSON key order differs`,
  );
}

describe("commands/page-reference (production main.ts CLI, refusals, EPIPE, and Python parity)", () => {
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
    20_000,
  );

  it.live(
    "matches Python `leaf page reference` with exact JSON value & key-order parity across all real examples/ and docs/ pages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-parity-" });

        const readJsonArray = (relPath: string) =>
          fs
            .readFileString(pathService.join(root, relPath))
            .pipe(Effect.map((s) => JSON.parse(s) as ReadonlyArray<string>));

        const examplesLayer = yield* readJsonArray("examples/layer.json");
        const docsLayer = yield* readJsonArray("docs/layer.json");

        interface ParityCase {
          readonly name: string;
          readonly packages: ReadonlyArray<string>;
          readonly pageFixtureDir?: string;
        }

        const cases: ReadonlyArray<ParityCase> = [
          { name: "bare", packages: [] },
          { name: "all-examples", packages: examplesLayer },
          { name: "all-docs", packages: docsLayer },
          {
            name: "multi-audience",
            packages: ["reading", "monitoring", "diff", "timeline", "fleet"],
          },
          {
            name: "data-explorer",
            packages: yield* readJsonArray("examples/data-explorer.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "data-explorer.page"),
          },
          {
            name: "drawer",
            packages: yield* readJsonArray("examples/drawer.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "drawer.page"),
          },
          {
            name: "jpeg",
            packages: yield* readJsonArray("examples/jpeg.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "jpeg.page"),
          },
          {
            name: "orders-store",
            packages: yield* readJsonArray("examples/orders-store.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "orders-store.page"),
          },
          {
            name: "p-values",
            packages: examplesLayer,
            pageFixtureDir: pathService.join(root, "examples", "p-values.page"),
          },
          {
            name: "payment-retry",
            packages: yield* readJsonArray("examples/payment-retry.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "payment-retry.page"),
          },
          {
            name: "pr-walkthrough",
            packages: examplesLayer,
            pageFixtureDir: pathService.join(root, "examples", "pr-walkthrough.page"),
          },
          {
            name: "queue",
            packages: yield* readJsonArray("examples/queue.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "queue.page"),
          },
          {
            name: "rust-sort",
            packages: yield* readJsonArray("examples/rust-sort.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "rust-sort.page"),
          },
          {
            name: "wt-merge",
            packages: yield* readJsonArray("examples/wt-merge.layer.json"),
            pageFixtureDir: pathService.join(root, "examples", "wt-merge.page"),
          },
        ];

        const pyScript = [
          "import json, shutil, sys",
          "from pathlib import Path",
          "from leaf.pages.vendoring import cmd_init",
          "from leaf.source.layer import selected_vocabulary",
          "from leaf.source.registry.storage import layer_record",
          "from leaf.source.vocabulary import read_page_registry",
          "tmp = Path(sys.argv[1])",
          "cases = json.loads(sys.argv[2])",
          "out = {}",
          "for case in cases:",
          "    page_dir = tmp / case['name']",
          "    cmd_init(page_dir, selected=tuple(case['packages']))",
          "    fixture = case.get('pageFixtureDir')",
          "    if fixture:",
          "        shutil.copytree(fixture, page_dir / 'page')",
          "    cand = read_page_registry(page_dir)",
          "    rec = layer_record(page_dir)",
          "    assert cand is not None and rec is not None",
          "    out[case['name']] = {**cand.registry, '$instructions': selected_vocabulary(rec, page_dir).instructions}",
          "print(json.dumps(out, ensure_ascii=False))",
        ].join("\n");

        const pyBatch = yield* runProcess(
          "uv",
          ["run", "python", "-c", pyScript, tmp, JSON.stringify(cases)],
          { cwd: root },
        );
        assert.strictEqual(pyBatch.exitCode, 0, `${pyBatch.stderr}\n${pyBatch.stdout}`);
        const pyByName = JSON.parse(pyBatch.stdout) as Record<string, unknown>;

        // Cross-check live `bin/leaf page reference` (via server/vendor/tsconfig.json) against Python's serving vocabulary on all-docs.
        const allDocsDir = pathService.join(tmp, "all-docs");
        const binLeafCli = yield* runProcess(
          pathService.join(root, "bin", "leaf"),
          ["page", "reference", allDocsDir],
          { cwd: root },
        );
        assert.strictEqual(
          binLeafCli.exitCode,
          0,
          `${binLeafCli.stderr}\n${binLeafCli.stdout}`,
        );
        assert.strictEqual(binLeafCli.stderr, "");
        assertJsonParity(
          JSON.parse(binLeafCli.stdout),
          pyByName["all-docs"],
          "bin/leaf page reference all-docs",
        );

        for (const testCase of cases) {
          const pageDir = pathService.join(tmp, testCase.name);
          const tsJson = yield* cmdReference(pageDir);
          assertJsonParity(tsJson, pyByName[testCase.name], testCase.name);
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    30_000,
  );
});
