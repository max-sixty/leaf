import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { cmdDataClear } from "../records/page-data";
import { DATA_SOURCE_RECORD, readData, sourceFilePath } from "../source/data";
import {
  FILE_BINDINGS_RECORD,
  boundPaths,
  hostBindingsPath,
  readFile,
  saveFile,
} from "../source/file-bindings";
import { readPageCandidate } from "../source/layer";
import {
  EVENTS_FILE,
  FILE_BINDINGS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
  pluginRoot,
} from "../storage/files";
import { runMainCli, runMainCliWithStdin } from "./cli-test-helpers";

const utf8Encoder = new TextEncoder();

const makeDataPage = Effect.fnUntraced(function* (
  root: string,
  name: string,
  options?: {
    readonly html?: string;
    readonly pageRegistry?: Record<string, unknown>;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = yield* canonicalPath(pathService.join(root, name));
  yield* fs.makeDirectory(pageDir, { recursive: true });
  yield* fs.writeFileString(pathService.join(pageDir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(pageDir, "layer.json"),
    JSON.stringify({
      format: `leaf-layer/${KERNEL_PROTOCOL}`,
      packages: ["default"],
    }) + "\n",
  );
  if (options?.pageRegistry !== undefined) {
    yield* fs.makeDirectory(pathService.join(pageDir, "page"), { recursive: true });
    yield* fs.writeFileString(
      pathService.join(pageDir, "page", "registry.json"),
      JSON.stringify(options.pageRegistry, null, 2) + "\n",
    );
  }
  if (options?.html !== undefined) {
    yield* fs.writeFileString(pathService.join(pageDir, "index.html"), options.html);
  }
  return pageDir;
});

const ROWS_REGISTRY = {
  $data: {
    contracts: {
      rows: {
        description: "String deployment rows.",
        schema: { type: "array", items: { type: "string" } },
      },
    },
  },
  "lf-test-rows": {
    description: "Test widget consuming rows.",
    attributes: {
      properties: { source: { type: "string" } },
      required: ["source"],
    },
    content: "empty",
    inputs: { data: { contract: "rows", source: "source" } },
    example: '<lf-test-rows id="ex-rows" source="deployments"></lf-test-rows>',
    instructions: "Use lf-test-rows with a rows source.",
  },
};

describe("commands/data and commands/file CLI", () => {
  it.live(
    "declares RESULT schemas in --help for data {set,clear} and file {bind,unbind}",
    () =>
      Effect.gen(function* () {
        for (const args of [
          ["data", "set", "--help"],
          ["data", "clear", "--help"],
          ["file", "bind", "--help"],
          ["file", "unbind", "--help"],
        ]) {
          const res = yield* runMainCli(args);
          assert.strictEqual(res.exitCode, 0, `${args.join(" ")}: ${res.stderr}`);
          assert.include(res.stdout, "RESULT");
        }
        const rootHelp = yield* runMainCli(["--help"]);
        assert.strictEqual(rootHelp.exitCode, 0);
        assert.include(rootHelp.stdout, "data");
        assert.include(rootHelp.stdout, "file");
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "exercises data set (JSON, --raw, --file, stdin, --contract, rebinding) and data clear end-to-end",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-data-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = { XDG_STATE_HOME: stateHome };

        const html =
          "<!doctype html><html><head><title>Data</title></head><body><main>" +
          '<lf-test-rows id="w-rows" source="deployments"></lf-test-rows>' +
          '<lf-text-document id="w-doc" source="notes"></lf-text-document>' +
          "</main></body></html>";
        const pageDir = yield* makeDataPage(dir, "page", {
          html,
          pageRegistry: ROWS_REGISTRY,
        });

        // 1. JSON via piped stdin on saved source (before any revision is activated).
        const written = yield* runMainCliWithStdin(
          ["data", "set", pageDir, "deployments"],
          '["api", "worker"]',
          { env },
        );
        assert.strictEqual(written.exitCode, 0, written.stderr || written.stdout);
        const first = JSON.parse(written.stdout) as {
          source: string;
          contract: string;
          revision: string;
          run: string;
          updated: string;
        };
        assert.strictEqual(first.source, "deployments");
        assert.strictEqual(first.contract, "rows");
        assert.match(first.revision, /^[0-9a-f]{16}$/);
        assert.match(first.run, /^[0-9a-f]{32}$/);
        assert.isFalse("value" in first);

        // 2. Re-writing the exact same value via --file keeps revision and mints a fresh run.
        const payloadPath = pathService.join(dir, "payload.json");
        yield* fs.writeFileString(payloadPath, '["api", "worker"]');
        const rewritten = yield* runMainCli(
          ["data", "set", pageDir, "deployments", "--file", payloadPath],
          { env },
        );
        assert.strictEqual(rewritten.exitCode, 0, rewritten.stderr || rewritten.stdout);
        const second = JSON.parse(rewritten.stdout) as typeof first;
        assert.strictEqual(second.revision, first.revision);
        assert.notStrictEqual(second.run, first.run);

        // 3. `--raw` stores text directly (including quotes/backslashes) via --file -.
        const rawText = '# Plan\n\nKeep "quotes" and \\backslash\n';
        const rawSet = yield* runMainCliWithStdin(
          ["data", "set", pageDir, "notes", "--raw", "--file", "-"],
          rawText,
          { env },
        );
        assert.strictEqual(rawSet.exitCode, 0, rawSet.stderr || rawSet.stdout);
        const rawOut = JSON.parse(rawSet.stdout) as typeof first;
        assert.strictEqual(rawOut.contract, "text-document");

        const candidate = yield* readPageCandidate(pageDir);
        assert.isNotNull(candidate);
        const stored = yield* readData(pageDir, candidate!.registry);
        assert.deepStrictEqual(stored.sources["deployments"]?.value, ["api", "worker"]);
        assert.strictEqual(stored.sources["notes"]?.value, rawText);

        const rawFilePath = pathService.join(dir, "raw-notes.md");
        const rawFileText = "# From file\n\nPlain UTF-8\n";
        yield* fs.writeFileString(rawFilePath, rawFileText);
        const rawFromFile = yield* runMainCli(
          ["data", "set", pageDir, "notes", "--raw", "--file", rawFilePath],
          { env },
        );
        assert.strictEqual(
          rawFromFile.exitCode,
          0,
          rawFromFile.stderr || rawFromFile.stdout,
        );
        const storedFromFile = yield* readData(pageDir, candidate!.registry);
        assert.strictEqual(storedFromFile.sources["notes"]?.value, rawFileText);

        // Dash-prefixed `--text` value (YAML frontmatter) is accepted cleanly.
        const frontmatter = "---\ntitle: x";
        const dashRaw = yield* runMainCli(
          ["data", "set", pageDir, "notes", "--raw", "--text", frontmatter],
          { env },
        );
        assert.strictEqual(dashRaw.exitCode, 0, dashRaw.stderr || dashRaw.stdout);
        const storedFrontmatter = yield* readData(pageDir, candidate!.registry);
        assert.strictEqual(storedFrontmatter.sources["notes"]?.value, frontmatter);

        // Bytes that aren't UTF-8 are refused, and the last good value stays.
        const notUtf8 = Uint8Array.of(0xff, 0xfe, 0x20, 0x6e, 0x6f, 0x74);
        const notUtf8Path = pathService.join(dir, "latin.txt");
        yield* fs.writeFile(notUtf8Path, notUtf8);
        const rawArgs = ["data", "set", pageDir, "notes", "--raw"];
        for (const [refused, named] of [
          [
            yield* runMainCli([...rawArgs, "--file", notUtf8Path], { env }),
            notUtf8Path,
          ],
          [yield* runMainCliWithStdin(rawArgs, notUtf8, { env }), "stdin"],
          [
            yield* runMainCliWithStdin([...rawArgs, "--file", "-"], notUtf8, { env }),
            "stdin",
          ],
        ] as const) {
          assert.strictEqual(refused.exitCode, 1, refused.stdout);
          assert.strictEqual(
            JSON.parse(refused.stdout).error,
            `${named} must be UTF-8`,
          );
        }
        const kept = yield* readData(pageDir, candidate!.registry);
        assert.strictEqual(kept.sources["notes"]?.value, frontmatter);

        // 4. `--contract` publishes an unbound source and refuses mismatch on bound source.
        const unboundOk = yield* runMainCli(
          ["data", "set", pageDir, "builds", "--contract", "rows", "--text", '["ok"]'],
          { env },
        );
        assert.strictEqual(unboundOk.exitCode, 0, unboundOk.stderr || unboundOk.stdout);
        assert.strictEqual(
          (JSON.parse(unboundOk.stdout) as typeof first).contract,
          "rows",
        );

        const mismatch = yield* runMainCli(
          [
            "data",
            "set",
            pageDir,
            "deployments",
            "--contract",
            "text-document",
            "--text",
            '"nope"',
          ],
          { env },
        );
        assert.strictEqual(mismatch.exitCode, 1);
        assert.include(
          JSON.parse(mismatch.stdout).error,
          "already bound to contract 'rows', not 'text-document'",
        );

        const undeclared = yield* runMainCli(
          ["data", "set", pageDir, "builds", "--contract", "missing", "--text", "[]"],
          { env },
        );
        assert.strictEqual(undeclared.exitCode, 1);
        assert.include(
          JSON.parse(undeclared.stdout).error,
          "undeclared contract 'missing'",
        );

        const badUnbound = yield* runMainCli(
          ["data", "set", pageDir, "builds", "--contract", "rows", "--text", "[1]"],
          { env },
        );
        assert.strictEqual(badUnbound.exitCode, 1);
        assert.include(JSON.parse(badUnbound.stdout).error, "value is invalid");

        // 5. Later saved source rebinding `deployments` to `text-document` overrides revision r1 cleanly.
        const activatedState = yield* runMainCli(["page", "state", pageDir], { env });
        assert.strictEqual(activatedState.exitCode, 0, activatedState.stderr);
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Rebound</title></head><body><main>" +
            '<lf-text-document id="w-doc" source="deployments"></lf-text-document>' +
            "</main></body></html>",
        );
        const rebound = yield* runMainCli(
          ["data", "set", pageDir, "deployments", "--raw", "--text", "Now text"],
          { env },
        );
        assert.strictEqual(rebound.exitCode, 0, rebound.stderr || rebound.stdout);
        assert.strictEqual(
          (JSON.parse(rebound.stdout) as typeof first).contract,
          "text-document",
        );

        // 6. `data clear` removes publication and is idempotent.
        const clear1 = yield* runMainCli(["data", "clear", pageDir, "deployments"], {
          env,
        });
        assert.strictEqual(clear1.exitCode, 0, clear1.stderr || clear1.stdout);
        assert.deepStrictEqual(JSON.parse(clear1.stdout), {
          source: "deployments",
          cleared: true,
        });
        const pubPath = DATA_SOURCE_RECORD.file(
          sourceFilePath(pageDir, "deployments", pathService),
          pathService,
        );
        assert.isFalse(yield* fs.exists(pubPath));

        const clear2 = yield* runMainCli(["data", "clear", pageDir, "deployments"], {
          env,
        });
        assert.strictEqual(clear2.exitCode, 0);
        assert.deepStrictEqual(JSON.parse(clear2.stdout), {
          source: "deployments",
          cleared: false,
        });
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses invalid data set payloads, overflowing JSON numbers, missing bodies, and bad contracts/names",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-data-refuse-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = { XDG_STATE_HOME: stateHome };

        const html =
          "<!doctype html><html><head><title>Data Refusals</title></head><body><main>" +
          '<lf-test-rows id="w-rows" source="deployments"></lf-test-rows>' +
          '<lf-text-document id="w-doc" source="notes"></lf-text-document>' +
          "</main></body></html>";
        const pageDir = yield* makeDataPage(dir, "page", {
          html,
          pageRegistry: ROWS_REGISTRY,
        });
        const payloadPath = pathService.join(dir, "payload.json");
        yield* fs.writeFileString(payloadPath, "[]");

        const checks = [
          [
            runMainCli(["data", "set", pageDir, "deployments", "--text", "[123]"], {
              env,
            }),
            1,
            "value is invalid",
          ],
          [
            runMainCli(["data", "set", pageDir, "deployments", "--text", "{broken"], {
              env,
            }),
            1,
            "invalid JSON",
          ],
          [
            runMainCli(["data", "set", pageDir, "deployments", "--text", "NaN"], {
              env,
            }),
            1,
            "invalid JSON",
          ],
          [
            runMainCli(["data", "set", pageDir, "deployments", "--text", "[1e999]"], {
              env,
            }),
            1,
            "non-finite number",
          ],
          [
            runMainCli(
              [
                "data",
                "set",
                pageDir,
                "deployments",
                "--text",
                '[{"id": 12345678901234567890}]',
              ],
              { env },
            ),
            1,
            "12345678901234567890 is past 2^53",
          ],
          [
            runMainCli(["data", "set", pageDir, "deployments"], { env }),
            1,
            "no JSON given",
          ],
          [
            runMainCliWithStdin(
              ["data", "set", pageDir, "deployments"],
              '["ignored"]',
              {
                env: { ...env, LEAF_STDIN_PIPED: "0" },
              },
            ),
            1,
            "no JSON given",
          ],
          [
            runMainCli(["data", "set", pageDir, "notes", "--raw"], { env }),
            1,
            "no text given",
          ],
          [
            runMainCli(
              [
                "data",
                "set",
                pageDir,
                "deployments",
                "--text",
                "[]",
                "--file",
                payloadPath,
              ],
              { env },
            ),
            2,
            "not both",
          ],
          [
            runMainCli(["data", "set", pageDir, "mystery", "--text", "[]"], { env }),
            1,
            "is named by no element of index.html",
          ],
          [
            runMainCli(["data", "set", pageDir, "Bad Name", "--text", "[]"], { env }),
            1,
            "invalid source name",
          ],
        ] as const;

        const results = yield* Effect.forEach(
          checks,
          ([eff, expectedExit, expectedMsg]) =>
            eff.pipe(Effect.map((res) => ({ res, expectedExit, expectedMsg }))),
          { concurrency: 4 },
        );
        for (const { res, expectedExit, expectedMsg } of results) {
          assert.strictEqual(res.exitCode, expectedExit, expectedMsg);
          assert.include(JSON.parse(res.stdout).error, expectedMsg);
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "exercises file bind and file unbind (inside/outside paths, symlinks, labels, validation, data refusal, and shape cleanup)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-file-cli-" });
        const stateHome = pathService.join(dir, "state");
        const env: Record<string, string | undefined> = { XDG_STATE_HOME: stateHome };
        const pageDir = yield* makeDataPage(dir, "page", {
          html: "<!doctype html><html><head><title>Files</title></head><body><main><p>Hi</p></main></body></html>",
        });

        const deployDir = pathService.join(dir, "deploy");
        const docsDir = pathService.join(dir, "docs");
        yield* fs.makeDirectory(deployDir, { recursive: true });
        yield* fs.makeDirectory(docsDir, { recursive: true });

        const valuesFile = yield* canonicalPath(
          pathService.join(deployDir, "values.yaml"),
        );
        const runbookFile = yield* canonicalPath(
          pathService.join(docsDir, "runbook.md"),
        );
        yield* fs.writeFile(
          valuesFile,
          utf8Encoder.encode("# café\r\nreplicas: 3\r\n"),
        );
        yield* fs.writeFileString(runbookFile, "# Runbook\n");

        // Symlink resolves to canonical target path on bind.
        const linkPath = pathService.join(dir, "values-link.yaml");
        yield* fs.symlink(valuesFile, linkPath);

        const bound1 = yield* runMainCli(
          ["file", "bind", pageDir, "values", linkPath],
          { env },
        );
        assert.strictEqual(bound1.exitCode, 0, bound1.stderr || bound1.stdout);
        const res1 = JSON.parse(bound1.stdout) as {
          binding: string;
          path: string;
          label: string;
          bytes: number;
        };
        assert.deepStrictEqual(res1, {
          binding: "values",
          path: valuesFile,
          label: "values.yaml",
          bytes: utf8Encoder.encode("# café\r\nreplicas: 3\r\n").byteLength,
        });

        // Binding a second file updates relative labels below common parent.
        const bound2 = yield* runMainCli(
          ["file", "bind", pageDir, "runbook", runbookFile],
          { env },
        );
        assert.strictEqual(bound2.exitCode, 0, bound2.stderr || bound2.stdout);
        assert.strictEqual(
          (JSON.parse(bound2.stdout) as typeof res1).label,
          "docs/runbook.md",
        );

        // Bound file refuses `data set` and `data clear`.
        const dataOnBound = yield* runMainCli(
          ["data", "set", pageDir, "values", "--raw", "--text", "override"],
          { env },
        );
        assert.strictEqual(dataOnBound.exitCode, 1);
        assert.include(JSON.parse(dataOnBound.stdout).error, "is a bound file");

        const clearOnBound = yield* runMainCli(["data", "clear", pageDir, "values"], {
          env,
        });
        assert.strictEqual(clearOnBound.exitCode, 1);
        assert.include(JSON.parse(clearOnBound.stdout).error, "is a bound file");

        // Binding a file inside pageDir stores a relative path in files@50.json and removes host grant.
        const insideFile = pathService.join(pageDir, "notes", "plan.md");
        yield* fs.makeDirectory(pathService.dirname(insideFile), { recursive: true });
        yield* fs.writeFileString(insideFile, "# Inside\n");
        const reboundInside = yield* runMainCli(
          ["file", "bind", pageDir, "values", insideFile],
          { env },
        );
        assert.strictEqual(
          reboundInside.exitCode,
          0,
          reboundInside.stderr || reboundInside.stdout,
        );

        const testLayer = LiveAgentsLayer.pipe(
          Layer.provideMerge(
            ConfigProvider.layer(
              ConfigProvider.fromEnvRecord({ XDG_STATE_HOME: stateHome }),
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const ownRec = yield* FILE_BINDINGS_RECORD.read(
            pathService.join(pageDir, FILE_BINDINGS_FILE),
          );
          assert.strictEqual(ownRec?.bindings["values"], "notes/plan.md");
          const hostRec = yield* FILE_BINDINGS_RECORD.read(
            yield* hostBindingsPath(pageDir),
          );
          assert.isUndefined(hostRec?.bindings["values"]);
          assert.strictEqual(hostRec?.bindings["runbook"], runbookFile);

          // Read & save work through existing FileBindings service.
          const snap = yield* readFile(pageDir, "values");
          assert.isNotNull(snap);
          assert.strictEqual(snap!.text, "# Inside\n");
          const saved = yield* saveFile(pageDir, "values", {
            revision: snap!.revision,
            text: "# Updated\n",
          });
          assert.strictEqual(saved.text, "# Updated\n");

          const locks = pathService.join(stateHome, "leaf", "path-locks");
          yield* fs.remove(locks, { recursive: true });
          yield* fs.writeFileString(locks, "");
          const refused = yield* saveFile(pageDir, "values", {
            revision: saved.revision,
            text: "# Again\n",
          }).pipe(Effect.flip);
          assert.strictEqual(
            refused.message,
            "Could not access the bound file: File already exists.",
          );
          yield* fs.remove(locks);
        }).pipe(Effect.provide(testLayer));

        // Refusal cases: invalid id, missing file, directory, self-grant, binary/UTF-8/mixed/oversize.
        const badId = yield* runMainCli(
          ["file", "bind", pageDir, "../bad", runbookFile],
          { env },
        );
        assert.strictEqual(badId.exitCode, 1);
        assert.include(JSON.parse(badId.stdout).error, "Binding id");

        const missingFile = yield* runMainCli(
          ["file", "bind", pageDir, "gone", pathService.join(dir, "nope.txt")],
          { env },
        );
        assert.strictEqual(missingFile.exitCode, 1);
        assert.strictEqual(
          JSON.parse(missingFile.stdout).error,
          `${pathService.join(dir, "nope.txt")}: No such file or directory`,
        );

        const dirBind = yield* runMainCli(
          ["file", "bind", pageDir, "folder", docsDir],
          { env },
        );
        assert.strictEqual(dirBind.exitCode, 1);
        assert.include(JSON.parse(dirBind.stdout).error, "not a regular file");

        const ownGrantsFile = FILE_BINDINGS_RECORD.file(
          pathService.join(pageDir, FILE_BINDINGS_FILE),
          pathService,
        );
        const selfGrant = yield* runMainCli(
          ["file", "bind", pageDir, "grants", ownGrantsFile],
          { env },
        );
        assert.strictEqual(selfGrant.exitCode, 1);
        assert.include(JSON.parse(selfGrant.stdout).error, "own file access grants");

        const badContentFile = pathService.join(dir, "bad.txt");
        for (const [bytes, expected] of [
          [new Uint8Array([0xff, 0xfe]), "UTF-8"],
          [utf8Encoder.encode("bin\0ary"), "binary control"],
          [utf8Encoder.encode("a\r\nb\n"), "mixed or unsupported"],
          [utf8Encoder.encode("old\r"), "mixed or unsupported"],
          [new Uint8Array(256 * 1024 + 1).fill(0x61), "256 KiB"],
        ] as const) {
          yield* fs.writeFile(badContentFile, bytes);
          const refused = yield* runMainCli(
            ["file", "bind", pageDir, "bad", badContentFile],
            { env },
          );
          assert.strictEqual(refused.exitCode, 1);
          assert.include(JSON.parse(refused.stdout).error, expected);
        }

        // Unbind removes grant + stale record shapes and is idempotent while leaving the file on disk.
        const stalePageRec = pathService.join(pageDir, "files@49.json");
        yield* fs.writeFileString(stalePageRec, '{"format":"leaf-file-bindings/49"}\n');

        for (let i = 0; i < 2; i++) {
          const unbound = yield* runMainCli(["file", "unbind", pageDir, "runbook"], {
            env,
          });
          assert.strictEqual(unbound.exitCode, 0, unbound.stderr || unbound.stdout);
          assert.deepStrictEqual(JSON.parse(unbound.stdout), {
            binding: "runbook",
            bound: false,
          });
        }

        assert.isFalse(yield* fs.exists(stalePageRec));
        assert.strictEqual(yield* fs.readFileString(runbookFile), "# Runbook\n");

        yield* Effect.gen(function* () {
          const paths = yield* boundPaths(pageDir);
          assert.isFalse(paths.has("runbook"));
          assert.isTrue(paths.has("values"));
          assert.isNull(yield* readFile(pageDir, "runbook"));
        }).pipe(Effect.provide(testLayer));

        // Direct `cmdDataClear` succeeds cleanly once unbound.
        const cleared = yield* cmdDataClear(pageDir, "runbook").pipe(
          Effect.provide(testLayer),
        );
        assert.deepStrictEqual(cleared, { source: "runbook", cleared: false });
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses data values a widget cannot show (duplicate record keys and unparsable browser URIs)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-data-widget-" });
        const env = { XDG_STATE_HOME: pathService.join(dir, "state") };
        const traceFixture = JSON.parse(
          yield* fs.readFileString(
            pathService.join(
              yield* pluginRoot(),
              "examples",
              "developer",
              "playwright-trace-gallery.data.json",
            ),
          ),
        ) as Record<string, Record<string, unknown>>;
        const traceValid = traceFixture["release-journey"]!;

        for (const testCase of [
          {
            name: "repeated-record-key",
            pkg: "file-tree",
            widget: '<lf-file-tree id="tree" source="value"></lf-file-tree>',
            valid: { files: [{ path: "src/app.py" }, { path: "src/lib.py" }] },
            invalid: {
              files: [
                { path: "src/app.py" },
                { path: "src/lib.py" },
                { path: "src/app.py" },
              ],
            },
            refusal: "record keys must be unique",
          },
          {
            name: "invalid-uri",
            pkg: "playwright",
            widget: '<lf-trace id="trace" source="value"></lf-trace>',
            valid: traceValid,
            invalid: { ...traceValid, viewerUrl: "http://a.test:99999/" },
            refusal: '"http://a.test:99999/" does not match format "uri"',
          },
        ] as const) {
          const page = pathService.join(dir, testCase.name);
          const init = yield* runMainCli(
            ["page", "init", "--package", testCase.pkg, page],
            { env },
          );
          assert.strictEqual(init.exitCode, 0, init.stdout + init.stderr);
          yield* fs.writeFileString(
            pathService.join(page, "index.html"),
            `<!doctype html><html lang="en"><head><title>Values</title></head><body><main>${testCase.widget}</main></body></html>`,
          );
          const accepted = yield* runMainCliWithStdin(
            ["data", "set", page, "value"],
            JSON.stringify(testCase.valid),
            { env },
          );
          assert.strictEqual(
            accepted.exitCode,
            0,
            `${testCase.name}: ${accepted.stdout}${accepted.stderr}`,
          );
          const refused = yield* runMainCliWithStdin(
            ["data", "set", page, "value"],
            JSON.stringify(testCase.invalid),
            { env },
          );
          assert.strictEqual(refused.exitCode, 1, testCase.name);
          assert.include(JSON.parse(refused.stdout).error, testCase.refusal);
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
