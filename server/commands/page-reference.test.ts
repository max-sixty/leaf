import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Stream } from "effect";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { runLeafCommand } from "../platform/cli-presenter";
import { LAYER_FILE } from "../source/layer";
import { KERNEL_PROTOCOL, type RegistryObject } from "../source/registry";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { pageReferenceCommand, ReferenceStdout } from "./page-reference";

const pageGroup = Command.make("page").pipe(
  Command.withDescription("Create, check, and read pages."),
  Command.withSubcommands([pageReferenceCommand]),
);

const testLeafCommand = Command.make("leaf").pipe(
  Command.withDescription("Build and run interactive pages."),
  Command.withSubcommands([pageGroup]),
);

const runReferenceInProcess = (
  args: ReadonlyArray<string>,
  options?: { readonly stderrApart?: boolean },
) =>
  Effect.gen(function* () {
    const stdout: Array<string> = [];
    const stderr: Array<string> = [];
    const result = yield* runLeafCommand(testLeafCommand, args, {
      version: `effect-v4/protocol-${KERNEL_PROTOCOL}`,
      stderrApart: options?.stderrApart ?? false,
      writeStdout: (line) => Effect.sync(() => void stdout.push(line)),
      writeStderr: (line) => Effect.sync(() => void stderr.push(line)),
    }).pipe(
      Effect.provideService(ReferenceStdout, (line) =>
        Effect.sync(() => void stdout.push(line)),
      ),
    );
    return { result, stdout, stderr };
  });

const collectStreamText = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (acc, chunk) => acc + chunk,
    ),
  );

const runProcess = (
  cmd: string,
  args: ReadonlyArray<string>,
  cwd?: string,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(cmd, args, {
        ...(cwd !== undefined ? { cwd } : {}),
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

/** Deep equality check that also asserts matching object key order. */
function diffJsonExact(
  left: unknown,
  right: unknown,
  location = "$",
): Array<string> {
  if (Object.is(left, right)) return [];
  if (
    typeof left !== typeof right ||
    left === null ||
    right === null ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return [
      `${location}: py=${JSON.stringify(left)} vs ts=${JSON.stringify(right)}`,
    ];
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    const diffs: Array<string> = [];
    const maxLen = Math.max(left.length, right.length);
    for (let i = 0; i < maxLen; i++) {
      diffs.push(...diffJsonExact(left[i], right[i], `${location}[${i}]`));
    }
    return diffs;
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  const diffs: Array<string> = [];
  for (const key of new Set([...aKeys, ...bKeys])) {
    if (!Object.hasOwn(a, key)) {
      diffs.push(`${location}.${key}: extra in ts`);
    } else if (!Object.hasOwn(b, key)) {
      diffs.push(`${location}.${key}: missing in ts`);
    } else {
      diffs.push(...diffJsonExact(a[key], b[key], `${location}.${key}`));
    }
  }
  if (diffs.length === 0 && JSON.stringify(aKeys) !== JSON.stringify(bKeys)) {
    diffs.push(
      `${location}: key order py=${JSON.stringify(aKeys)} vs ts=${JSON.stringify(bKeys)}`,
    );
  }
  return diffs;
}

describe("commands/page-reference (effect/cli, refusals, subprocess, and Python parity)", () => {
  it.live(
    "prints composed vocabulary on stdout, accepts PAGE/index.html, and routes refusals with findings to stdout",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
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
        const okDir = yield* runReferenceInProcess(["page", "reference", pageDir]);
        assert.strictEqual(okDir.result.exitCode, 0);
        assert.strictEqual(okDir.stderr.length, 0);
        assert.strictEqual(okDir.stdout.length, 1);
        const parsed = JSON.parse(okDir.stdout[0]!) as RegistryObject;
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
        const okHtml = yield* runReferenceInProcess([
          "page",
          "reference",
          pathService.join(pageDir, "index.html"),
        ]);
        assert.strictEqual(okHtml.result.exitCode, 0);
        assert.strictEqual(okHtml.stdout[0], okDir.stdout[0]);

        // --help prints plain text
        const help = yield* runReferenceInProcess(["page", "reference", "--help"]);
        assert.strictEqual(help.result.exitCode, 0);
        assert.include(help.stdout.join("\n"), "Print the elements a page may use");

        // Usage error -> exit 2, JSON refusal on stdout
        const usageErr = yield* runReferenceInProcess([
          "page",
          "reference",
          "--bogus",
          pageDir,
        ]);
        assert.strictEqual(usageErr.result.exitCode, 2);
        assert.strictEqual(usageErr.stderr.length, 0);
        const usageJson = JSON.parse(usageErr.stdout[0]!) as Record<string, unknown>;
        assert.include(String(usageJson["error"]), "--bogus");
        assert.isString(usageJson["usage"]);

        // Invalid page/registry.json -> exit 1, refusal JSON on stdout with findings + stderr line when apart
        yield* fs.makeDirectory(pathService.join(pageDir, "page"));
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "registry.json"),
          JSON.stringify({
            "lf-bad": { description: "Bad.", attributes: { type: "wrong" } },
          }),
        );
        const badDecl = yield* runReferenceInProcess(["page", "reference", pageDir], {
          stderrApart: true,
        });
        assert.strictEqual(badDecl.result.exitCode, 1);
        assert.strictEqual(badDecl.stdout.length, 1);
        assert.strictEqual(badDecl.stderr.length, 1);
        assert.include(badDecl.stderr[0]!, "leaf: ");
        const badDeclJson = JSON.parse(badDecl.stdout[0]!) as {
          error: string;
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(badDeclJson.findings.length, 1);
        assert.strictEqual(badDeclJson.findings[0]!["code"], "attributes-schema");
        assert.strictEqual(badDeclJson.findings[0]!["at"], "<lf-bad>");
        assert.isUndefined(badDeclJson.findings[0]!["text"]);

        // Missing layer.json -> exit 1 on stdout
        yield* fs.remove(pathService.join(pageDir, LAYER_FILE));
        const noLayer = yield* runReferenceInProcess(["page", "reference", pageDir]);
        assert.strictEqual(noLayer.result.exitCode, 1);
        const noLayerJson = JSON.parse(noLayer.stdout[0]!) as Record<string, unknown>;
        assert.include(String(noLayerJson["error"]), `no ${LAYER_FILE}`);

        // Newer protocol -> exit 1 on stdout with newer-layer finding
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL + 5}`, packages: [] }),
        );
        const newer = yield* runReferenceInProcess(["page", "reference", pageDir]);
        assert.strictEqual(newer.result.exitCode, 1);
        const newerJson = JSON.parse(newer.stdout[0]!) as {
          error: string;
          findings: Array<Record<string, unknown>>;
        };
        assert.strictEqual(newerJson.findings[0]!["code"], "newer-layer");
        assert.include(newerJson.error, "Use a newer Leaf");

        // Uninitialized directory -> exit 1 on stdout
        const uninit = pathService.join(tmp, "uninit");
        yield* fs.makeDirectory(uninit);
        const uninitRes = yield* runReferenceInProcess(["page", "reference", uninit]);
        assert.strictEqual(uninitRes.result.exitCode, 1);
        assert.include(
          String((JSON.parse(uninitRes.stdout[0]!) as Record<string, unknown>)["error"]),
          "is not an initialized page",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "runs cleanly in a cold Bun subprocess via default ReferenceStdout and handles EPIPE quietly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-sub-" });
        const pageDir = pathService.join(tmp, "page");
        yield* fs.makeDirectory(pageDir);
        yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(pageDir, LAYER_FILE),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["reading", "diff", "timeline", "fleet"],
          }),
        );

        const runnerCode = [
          `import { BunServices } from "@effect/platform-bun";`,
          `import { Effect } from "effect";`,
          `import { Command } from "effect/cli";`,
          `import { runLeafCommand } from "./server/platform/cli-presenter";`,
          `import { pageReferenceCommand } from "./server/commands/page-reference";`,
          `const cli = Command.make("leaf").pipe(Command.withSubcommands([Command.make("page").pipe(Command.withSubcommands([pageReferenceCommand]))]));`,
          `const res = await Effect.runPromise(runLeafCommand(cli, process.argv.slice(1), { version: "test" }).pipe(Effect.provide(BunServices.layer)));`,
          `if (res.exitCode !== 0) process.exitCode = res.exitCode;`,
        ].join(" ");

        // Full cold subprocess run
        const cold = yield* runProcess(
          process.execPath,
          ["--no-install", "-e", runnerCode, "page", "reference", pageDir],
          root,
        );
        assert.strictEqual(cold.exitCode, 0, cold.stderr);
        assert.strictEqual(cold.stderr, "");
        const parsed = JSON.parse(cold.stdout.trim()) as RegistryObject;
        assert.isDefined(parsed["lf-fleet"]);
        assert.isDefined(parsed["lf-timeline"]);
        assert.isDefined(parsed["$instructions"]);

        // Piped to `head -c 64` (triggers EPIPE on >100KB output) exits 0 cleanly
        const cmd = `set -o pipefail; ${JSON.stringify(process.execPath)} --no-install -e ${JSON.stringify(runnerCode)} page reference ${JSON.stringify(pageDir)} | head -c 64`;
        const piped = yield* runProcess("bash", ["-c", cmd], root);
        assert.strictEqual(piped.exitCode, 0, piped.stderr);
        assert.strictEqual(piped.stderr, "");
        assert.isTrue(piped.stdout.startsWith('{"$public-modules":'));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    15_000,
  );

  it.live(
    "matches Python `leaf page reference` with exact JSON & key-order parity across real examples/ and docs/ pages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-ref-parity-" });

        const examplesLayer = JSON.parse(
          yield* fs.readFileString(pathService.join(root, "examples", "layer.json")),
        ) as ReadonlyArray<string>;
        const docsLayer = JSON.parse(
          yield* fs.readFileString(pathService.join(root, "docs", "layer.json")),
        ) as ReadonlyArray<string>;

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
            packages: ["ui"],
            pageFixtureDir: pathService.join(root, "examples", "data-explorer.page"),
          },
          {
            name: "orders-store",
            packages: ["monitoring"],
            pageFixtureDir: pathService.join(root, "examples", "orders-store.page"),
          },
          {
            name: "wt-merge",
            packages: JSON.parse(
              yield* fs.readFileString(
                pathService.join(root, "examples", "wt-merge.layer.json"),
              ),
            ) as ReadonlyArray<string>,
            pageFixtureDir: pathService.join(root, "examples", "wt-merge.page"),
          },
          {
            name: "pr-walkthrough",
            packages: ["reading"],
            pageFixtureDir: pathService.join(root, "examples", "pr-walkthrough.page"),
          },
        ];

        // Initialize all 8 real pages and collect Python's `cmd_reference` outputs
        // in one Python process to avoid spawning 16 `uv run` subprocesses during vitest.
        const pyScript = [
          "import json, shutil, sys",
          "from pathlib import Path",
          "from leaf.pages.vendoring import cmd_init",
          "from leaf.source.vocabulary import cmd_reference",
          "tmp = Path(sys.argv[1])",
          "cases = json.loads(sys.argv[2])",
          "out = {}",
          "for case in cases:",
          "    page_dir = tmp / case['name']",
          "    cmd_init(page_dir, selected=tuple(case['packages']))",
          "    fixture = case.get('pageFixtureDir')",
          "    if fixture:",
          "        shutil.copytree(fixture, page_dir / 'page')",
          "    out[case['name']] = cmd_reference(page_dir)",
          "print(json.dumps(out, ensure_ascii=False))",
        ].join("\n");

        const pyBatch = yield* runProcess(
          "uv",
          ["run", "python", "-c", pyScript, tmp, JSON.stringify(cases)],
          root,
        );
        assert.strictEqual(pyBatch.exitCode, 0, `${pyBatch.stderr}\n${pyBatch.stdout}`);
        const pyByName = JSON.parse(pyBatch.stdout) as Record<string, unknown>;

        // Also cross-check Python's live CLI (`uv run python -m leaf page reference`) on all-docs.
        const pyCli = yield* runProcess(
          "uv",
          ["run", "python", "-m", "leaf", "page", "reference", pathService.join(tmp, "all-docs")],
          root,
        );
        assert.strictEqual(pyCli.exitCode, 0, `${pyCli.stderr}\n${pyCli.stdout}`);
        assert.deepStrictEqual(
          diffJsonExact(JSON.parse(pyCli.stdout), pyByName["all-docs"]),
          [],
        );

        for (const testCase of cases) {
          const pageDir = pathService.join(tmp, testCase.name);
          const tsRes = yield* runReferenceInProcess(["page", "reference", pageDir]);
          assert.strictEqual(tsRes.result.exitCode, 0, `ts reference ${testCase.name}`);
          assert.strictEqual(tsRes.stderr.length, 0);
          assert.strictEqual(tsRes.stdout.length, 1);
          const tsJson = JSON.parse(tsRes.stdout[0]!) as unknown;

          const diffs = diffJsonExact(pyByName[testCase.name], tsJson);
          assert.deepStrictEqual(
            diffs,
            [],
            `parity diffs for ${testCase.name}:\n${diffs.slice(0, 10).join("\n")}`,
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    30_000,
  );
});
