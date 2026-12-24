import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestConsole } from "effect/testing";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { runLeafCommand } from "../platform/cli-presenter";
import { FileLock } from "../platform/file-lock";
import { canonicalJsonBytes, sha256Digest } from "../source/html";
import { inspectPage } from "../source/inspect";
import { EVENTS_FILE, pluginRoot } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { collectStreamText, runMainCli } from "./cli-test-helpers";
import { pageInspectCommand } from "./page-inspect";

type PageInspectionReport = Effect.Success<ReturnType<typeof inspectPage>>;

const textEncoder = new TextEncoder();

const leafPage = (title: string, body: string, head = ""): string =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n${head}\n</head>\n<body>\n<main class="layout-column">\n${body}\n</main>\n</body>\n</html>\n`;

const initPageDir = Effect.fn("test.initPageDir")(function* (
  packages: ReadonlyArray<string> = ["reading"],
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-inspect-" });
  yield* fs.writeFileString(pathService.join(dir, EVENTS_FILE), "");
  yield* fs.writeFileString(
    pathService.join(dir, "layer.json"),
    `${JSON.stringify({
      format: `leaf-layer/${kernelRegistry.$events.protocol}`,
      packages,
    })}\n`,
  );
  return dir;
});

const writeStoredRevision = Effect.fn("test.writeStoredRevision")(function* (
  pageDir: string,
  revision: number,
  html: string,
  options?: {
    readonly packages?: ReadonlyArray<string>;
    readonly resources?: Readonly<Record<string, string>>;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const revDir = pathService.join(pageDir, "revisions");
  yield* fs.makeDirectory(revDir, { recursive: true });

  const htmlBytes = textEncoder.encode(html);
  const htmlDigest = sha256Digest(htmlBytes);
  yield* fs.writeFile(
    pathService.join(revDir, `${sha256Hex(htmlBytes)}.html`),
    htmlBytes,
  );

  const manifestResources: Record<string, string> = {};
  for (const [logical, content] of Object.entries(options?.resources ?? {})) {
    const bytes = textEncoder.encode(content);
    const digest = sha256Digest(bytes);
    manifestResources[logical] = digest;
    const ext = pathService.extname(logical).toLowerCase();
    yield* fs.writeFile(pathService.join(revDir, `${sha256Hex(bytes)}${ext}`), bytes);
  }

  const manifestBytes = canonicalJsonBytes({
    html: htmlDigest,
    layer: { packages: options?.packages ?? ["reading"] },
    resources: manifestResources,
  });
  const manifestHash = sha256Hex(manifestBytes).slice(0, 16);
  const activation = `r${revision}-${manifestHash}`;
  yield* fs.writeFile(pathService.join(revDir, `${manifestHash}.json`), manifestBytes);

  const logPath = pathService.join(pageDir, EVENTS_FILE);
  const existing = yield* fs.readFileString(logPath);
  const event = {
    id: `rev-${revision}`,
    kind: "revision",
    author: "agent",
    ts: "2026-01-01T00:00:00Z",
    revision,
    activation,
  };
  yield* fs.writeFileString(logPath, `${existing}${JSON.stringify(event)}\n`);
  return activation;
});

const leafTestRootCommand = Command.make("leaf").pipe(
  Command.withSubcommands([
    Command.make("page").pipe(Command.withSubcommands([pageInspectCommand])),
  ]),
);

const runInspectCli = (
  args: ReadonlyArray<string>,
  options?: { readonly stderrApart?: boolean },
) =>
  Effect.gen(function* () {
    const result = yield* runLeafCommand(leafTestRootCommand, args, {
      version: `effect-v4/protocol-${kernelRegistry.$events.protocol}`,
      stderrApart: options?.stderrApart ?? false,
    });
    const stdout = (yield* TestConsole.logLines).map(String);
    const stderr = (yield* TestConsole.errorLines).map(String);
    return { result, stdout, stderr };
  }).pipe(Effect.provide(TestConsole.layer));

describe("commands/page-inspect (model & CLI parity)", () => {
  it.live(
    "attributes nested CSS, @import graphs, unused files, page widgets, scripts, and sample documents without activating",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* initPageDir(["reading"]);
        const authored = pathService.join(pageDir, "page");
        yield* fs.makeDirectory(pathService.join(authored, "widgets"), {
          recursive: true,
        });

        const shared = "p { color: red !important; & strong { color: blue; } }";
        const sheet =
          '@import "./shared.css"; @media (width > 20em) { p { margin: 0; } }';
        const unused = "p { padding: 999px; }";
        const downloadScript = "export const download = true;";
        const widgetScript = "export const styling = `p { color: blue }`;";
        const script = 'import "./shared.js"; export const label = "é";';
        const sharedScript = "export const shared = true;";
        const inlineScript = 'import "./page/main.js";';

        yield* fs.writeFileString(pathService.join(authored, "style.css"), sheet);
        yield* fs.writeFileString(pathService.join(authored, "shared.css"), shared);
        yield* fs.writeFileString(pathService.join(authored, "unused.css"), unused);
        yield* fs.writeFileString(
          pathService.join(authored, "download.js"),
          downloadScript,
        );
        yield* fs.writeFileString(
          pathService.join(authored, "widgets", "lf-options.js"),
          widgetScript,
        );
        yield* fs.writeFileString(pathService.join(authored, "main.js"), script);
        yield* fs.writeFileString(
          pathService.join(authored, "shared.js"),
          sharedScript,
        );

        const source = leafPage(
          "Inspection",
          '<p id="intro" style="--label: &quot;é&quot;; color: green">Hi</p>\n' +
            '<a download href="page/download.js">Download module</a>\n' +
            '<template id="child" data-sample>\n' +
            `<script type="module">${inlineScript}</script>\n` +
            "<style>p { padding: 1px; }</style>\n" +
            '<link rel="stylesheet" href="page/shared.css">\n' +
            '<p id="child-p">Child</p></template>',
          "<style>p { display: block; }</style>\n" +
            '<script type="module" src="page/main.js"></script>\n' +
            '<script type="application/json">{"not":"executable"}</script>\n' +
            '<link rel="stylesheet" href="page/style.css">',
        );
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), source);

        const cliRes = yield* runMainCli(["page", "inspect", pageDir], {
          env: { LEAF_STDERR_APART: "0" },
        });
        assert.strictEqual(cliRes.exitCode, 0, cliRes.stderr);
        assert.strictEqual(cliRes.stderr, "");

        // Inspection never writes revisions or alters events.jsonl.
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(pageDir, EVENTS_FILE)),
          "",
        );

        const reading = JSON.parse(cliRes.stdout.trim()) as PageInspectionReport;
        const pageSources = reading.css.sources.filter((s) => s.owner === "page");
        assert.strictEqual(pageSources.length, 6);

        const unusedEntry = pageSources.find((s) => s.path === "page/unused.css");
        assert.deepStrictEqual(unusedEntry?.documents, []);

        const imported = pageSources.find((s) => s.path === "page/shared.css");
        assert.deepStrictEqual(imported?.documents, ["index.html", "index.html#child"]);
        assert.strictEqual(imported?.rules, 2);
        assert.strictEqual(imported?.declarations, 2);
        assert.strictEqual(imported?.important, 1);

        const expectedCssBytes = [
          shared,
          sheet,
          unused,
          "p { display: block; }",
          "p { padding: 1px; }",
          '--label: "é"; color: green',
        ].reduce((sum, css) => sum + textEncoder.encode(css).byteLength, 0);

        assert.deepStrictEqual(reading.css.page, {
          bytes: expectedCssBytes,
          rules: 8,
          declarations: 8,
          inline_styles: 1,
          important: 1,
        });

        const childStyle = pageSources.find(
          (s) =>
            s.kind === "style" &&
            s.documents.length === 1 &&
            s.documents[0] === "index.html#child",
        );
        assert.isDefined(childStyle);
        assert.strictEqual(
          source.split("\n")[childStyle!.line - 1],
          "<style>p { padding: 1px; }</style>",
        );
        assert.isAbove(reading.css.layer.bytes, 0);
        assert.deepStrictEqual(reading.page_widgets, [
          { tag: "lf-options", path: "page/widgets/lf-options.js" },
        ]);

        const expectedJsBytes = [
          script,
          sharedScript,
          inlineScript,
          downloadScript,
          widgetScript,
        ].reduce((sum, text) => sum + textEncoder.encode(text).byteLength, 0);
        assert.deepStrictEqual(reading.javascript.page, {
          bytes: expectedJsBytes,
          files: 4,
          inline_scripts: 1,
        });
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "distinguishes working CSS from a captured --revision N and refuses unknown revisions",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* initPageDir(["reading"]);
        const authored = pathService.join(pageDir, "page");
        yield* fs.makeDirectory(authored, { recursive: true });

        const cssPath = pathService.join(authored, "style.css");
        const cssV1 = "p { color: red; }";
        yield* fs.writeFileString(cssPath, cssV1);

        const source = leafPage(
          "Inspection",
          '<p id="p">Text</p>',
          '<link rel="stylesheet" href="page/style.css">',
        );
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), source);
        yield* writeStoredRevision(pageDir, 1, source, {
          resources: { "/page/style.css": cssV1 },
        });

        const original = yield* inspectPage(pageDir, 1).pipe(
          Effect.provide(FileLock.layer),
        );
        yield* fs.writeFileString(cssPath, "p { color: red; margin: 0; }");
        const current = yield* inspectPage(pageDir).pipe(
          Effect.provide(FileLock.layer),
        );

        assert.strictEqual(original.basis.revision, 1);
        assert.strictEqual(current.basis.revision, null);
        assert.strictEqual(current.basis.source_digest, original.basis.source_digest);
        assert.notStrictEqual(
          current.basis.artifact_digest,
          original.basis.artifact_digest,
        );
        const reRead = yield* inspectPage(pageDir, 1).pipe(
          Effect.provide(FileLock.layer),
        );
        assert.deepStrictEqual(reRead.css, original.css);
        assert.strictEqual(
          current.css.page.declarations,
          original.css.page.declarations + 1,
        );

        // CLI accepts PAGE/index.html as well as PAGE and --revision 1.
        const viaIndex = yield* runMainCli([
          "page",
          "inspect",
          pathService.join(pageDir, "index.html"),
          "--revision",
          "1",
        ]);
        assert.strictEqual(viaIndex.exitCode, 0, viaIndex.stderr);
        assert.deepStrictEqual(
          (JSON.parse(viaIndex.stdout.trim()) as PageInspectionReport).css,
          original.css,
        );

        // Unknown revision refuses with exit 1 and JSON error on stdout.
        const unknownRev = yield* runInspectCli([
          "page",
          "inspect",
          pageDir,
          "--revision",
          "20",
        ]);
        assert.strictEqual(unknownRev.result.exitCode, 1);
        const refusal = JSON.parse(unknownRev.stdout[0]!) as Record<string, unknown>;
        assert.include(String(refusal.error), "unknown revision r20");
        assert.deepStrictEqual(refusal.findings, []);

        // Invalid --revision 0 refuses with exit 2 (usage error).
        const zeroRev = yield* runInspectCli([
          "page",
          "inspect",
          pageDir,
          "--revision",
          "0",
        ]);
        assert.strictEqual(zeroRev.result.exitCode, 2);
        const zeroRefusal = JSON.parse(zeroRev.stdout[0]!) as Record<string, unknown>;
        assert.isString(zeroRefusal.error);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reports css-dropped syntax advice without failing and refuses missing linked stylesheets",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* initPageDir(["reading"]);

        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          leafPage(
            "Partial",
            '<p id="p">Text</p>',
            "<style>p { color: red; broken; margin: 0; }</style>",
          ),
        );
        const partial = yield* inspectPage(pageDir).pipe(
          Effect.provide(FileLock.layer),
        );
        const style = partial.css.sources.find((s) => s.kind === "style");
        assert.isDefined(style);
        assert.strictEqual(style!.syntax_errors[0]?.code, "css-dropped");
        assert.isTrue(partial.css.coverage.at(-1)?.startsWith("CSS syntax errors"));

        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          leafPage(
            "Missing",
            '<p id="p">Text</p>',
            '<link rel="stylesheet" href="page/missing.css">',
          ),
        );
        const missing = yield* runInspectCli(["page", "inspect", pageDir], {
          stderrApart: true,
        });
        assert.strictEqual(missing.result.exitCode, 1);
        assert.include(missing.stderr[0]!, "missing.css");
        const missingJson = JSON.parse(missing.stdout[0]!) as {
          readonly error: string;
          readonly findings: ReadonlyArray<{
            readonly code: string;
            readonly severity: string;
            readonly values: Readonly<Record<string, unknown>>;
          }>;
        };
        assert.include(missingJson.error, "missing.css");
        assert.deepStrictEqual(missingJson.findings, [
          {
            code: "dependency-unreadable",
            severity: "error",
            values: {
              file: "/page/missing.css",
              error: "No such file or directory",
            },
          },
        ]);

        // Dangling symlink pointing outside page/ refuses with dependency-symlink (matching Python Path.resolve).
        yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
          recursive: true,
        });
        yield* fs.symlink(
          pathService.join(pageDir, "outside-does-not-exist.css"),
          pathService.join(pageDir, "page", "escape.css"),
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          leafPage("Escape", '<p id="p">Text</p>'),
        );
        const escaped = yield* runInspectCli(["page", "inspect", pageDir]);
        assert.strictEqual(escaped.result.exitCode, 1);
        const escapedJson = JSON.parse(escaped.stdout[0]!) as {
          readonly findings: ReadonlyArray<{ readonly code: string }>;
        };
        assert.strictEqual(escapedJson.findings[0]?.code, "dependency-symlink");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "handles UTF-8 BOM files, symlinked page/ directories, non-ASCII filenames, missing revisions/, and malformed manifests",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* initPageDir(["reading"]);
        const authored = pathService.join(pageDir, "page");
        const realSub = pathService.join(authored, "real");
        const outsideDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-outside-",
        });
        yield* fs.makeDirectory(realSub, { recursive: true });
        yield* fs.writeFileString(pathService.join(outsideDir, "secret.css"), "a{}");
        yield* fs.writeFileString(pathService.join(realSub, "inside.css"), "b{}");
        // Symlinked directories under page/ must be skipped, never read as files.
        yield* fs.symlink(outsideDir, pathService.join(authored, "linked-out"));
        yield* fs.symlink(realSub, pathService.join(authored, "linked-in"));

        const cssText = "\ufeffp { color: red; }";
        const cssBytes = textEncoder.encode(cssText);
        yield* fs.writeFile(pathService.join(authored, "café.css"), cssBytes);

        const htmlText = `\ufeff${leafPage("BOM", '<p id="p">Hi</p>', '<link rel="stylesheet" href="page/caf%C3%A9.css">')}`;
        const htmlBytes = textEncoder.encode(htmlText);
        yield* fs.writeFile(pathService.join(pageDir, "index.html"), htmlBytes);

        const reading = yield* inspectPage(pageDir).pipe(
          Effect.provide(FileLock.layer),
        );
        assert.strictEqual(reading.basis.source_digest, sha256Digest(htmlBytes));
        const cafe = reading.css.sources.find((s) => s.path === "page/café.css");
        assert.isDefined(cafe);
        assert.strictEqual(cafe!.bytes, cssBytes.byteLength);

        const expectedManifest = canonicalJsonBytes({
          html: sha256Digest(htmlBytes),
          layer: { packages: ["reading"] },
          resources: {
            "/page/café.css": sha256Digest(cssBytes),
            "/page/real/inside.css": sha256Digest(textEncoder.encode("b{}")),
          },
        });
        assert.strictEqual(
          reading.basis.artifact_digest,
          sha256Digest(expectedManifest),
        );

        // Missing revisions/ refuses with a full subject ("Leaf can't read the page: it lacks...").
        const activation = "r1-0123456789abcdef";
        yield* fs.writeFileString(
          pathService.join(pageDir, EVENTS_FILE),
          `${JSON.stringify({ id: "rev-1", kind: "revision", author: "agent", ts: "2026-01-01T00:00:00Z", revision: 1, activation })}\n`,
        );
        const missingRev = yield* runInspectCli([
          "page",
          "inspect",
          pageDir,
          "--revision",
          "1",
        ]);
        assert.strictEqual(missingRev.result.exitCode, 1);
        assert.include(
          missingRev.stdout[0]!,
          `Leaf can't read the page: it lacks the files of ${activation}`,
        );

        // Malformed manifest schema (non-string resource digest) refuses cleanly.
        const revDir = pathService.join(pageDir, "revisions");
        yield* fs.makeDirectory(revDir, { recursive: true });
        yield* fs.writeFileString(
          pathService.join(revDir, "0123456789abcdef.json"),
          JSON.stringify({
            html: "sha256:abc",
            layer: { packages: ["reading"] },
            resources: { "/page/a.css": 123 },
          }),
        );
        const badManifest = yield* runInspectCli([
          "page",
          "inspect",
          pageDir,
          "--revision",
          "1",
        ]);
        assert.strictEqual(badManifest.result.exitCode, 1);
        assert.include(badManifest.stdout[0]!, "unexpected revision manifest shape");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses uninitialized pages, missing layer.json, and incompatible layer protocols",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const uninitDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-inspect-uninit-",
        });

        const uninit = yield* runInspectCli(["page", "inspect", uninitDir]);
        assert.strictEqual(uninit.result.exitCode, 1);
        assert.include(uninit.stdout[0]!, "is not an initialized page");

        // Initialized events.jsonl + index.html without layer.json.
        yield* fs.writeFileString(pathService.join(uninitDir, EVENTS_FILE), "");
        yield* fs.writeFileString(
          pathService.join(uninitDir, "index.html"),
          leafPage("No Layer", "<p>Hi</p>"),
        );
        const noLayer = yield* runInspectCli(["page", "inspect", uninitDir]);
        assert.strictEqual(noLayer.result.exitCode, 1);
        assert.include(noLayer.stdout[0]!, "page has no layer");

        // Newer protocol in layer.json is refused with structured newer-layer finding.
        yield* fs.writeFileString(
          pathService.join(uninitDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${kernelRegistry.$events.protocol + 5}`,
            packages: [],
          }),
        );
        const newer = yield* runInspectCli(["page", "inspect", uninitDir]);
        assert.strictEqual(newer.result.exitCode, 1);
        const newerJson = JSON.parse(newer.stdout[0]!) as {
          readonly error: string;
          readonly findings: ReadonlyArray<{ readonly code: string }>;
        };
        assert.include(newerJson.error, "initialized by a Leaf newer than this one");
        assert.strictEqual(newerJson.findings[0]?.code, "newer-layer");

        // Unavailable package in layer.json refuses with layer-unavailable finding and repair instructions.
        yield* fs.writeFileString(
          pathService.join(uninitDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${kernelRegistry.$events.protocol}`,
            packages: ["no-such-package"],
          }),
        );
        const badPkg = yield* runInspectCli(["page", "inspect", uninitDir]);
        assert.strictEqual(badPkg.result.exitCode, 1);
        const badPkgJson = JSON.parse(badPkg.stdout[0]!) as {
          readonly error: string;
          readonly findings: ReadonlyArray<{ readonly code: string }>;
        };
        assert.include(badPkgJson.error, "no-such-package");
        assert.include(badPkgJson.error, "leaf page init");
        assert.strictEqual(badPkgJson.findings[0]?.code, "layer-unavailable");

        // Invalid page/registry.json refuses with structured registry findings from Stage 2D.
        yield* fs.writeFileString(
          pathService.join(uninitDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${kernelRegistry.$events.protocol}`,
            packages: ["reading"],
          }),
        );
        yield* fs.makeDirectory(pathService.join(uninitDir, "page"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(uninitDir, "page", "registry.json"),
          JSON.stringify({ "lf-bad": { description: "" } }),
        );
        const badReg = yield* runInspectCli(["page", "inspect", uninitDir]);
        assert.strictEqual(badReg.result.exitCode, 1);
        const badRegJson = JSON.parse(badReg.stdout[0]!) as {
          readonly error: string;
          readonly findings: ReadonlyArray<{
            readonly code: string;
            readonly severity: string;
          }>;
        };
        assert.isAbove(badRegJson.findings.length, 0);
        assert.strictEqual(badRegJson.findings[0]?.severity, "error");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "runs end-to-end through cold `bin/leaf page inspect` (saved, --revision, quiet EPIPE, and structured refusal)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const root = yield* pluginRoot();
        const binLeaf = pathService.join(root, "bin", "leaf");
        const pageDir = yield* initPageDir(["reading"]);
        const source = leafPage(
          "Subprocess",
          '<p id="p">Hello from main entrypoint</p>',
          "<style>p { color: navy; }</style>",
        );
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), source);
        yield* writeStoredRevision(pageDir, 1, source);

        const runBinLeaf = (args: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(binLeaf, args, {
                cwd: root,
                env: { LEAF_STDERR_APART: "0" },
                extendEnv: true,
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

        const saved = yield* runBinLeaf(["page", "inspect", pageDir]);
        assert.strictEqual(saved.exitCode, 0, saved.stderr);
        assert.strictEqual(saved.stderr, "");
        const savedReport = JSON.parse(saved.stdout) as PageInspectionReport;
        assert.strictEqual(savedReport.basis.revision, null);
        assert.strictEqual(savedReport.css.page.rules, 1);
        assert.strictEqual(savedReport.words.scanned, 4);

        const help = yield* runBinLeaf(["page", "inspect", "--help"]);
        assert.strictEqual(help.exitCode, 0, help.stderr);
        assert.include(help.stdout, "\nRESULT\n");
        assert.include(help.stdout, "  basis: object");
        assert.include(help.stdout, "  words: object");
        assert.include(help.stdout, "\nTYPES\n");
        assert.include(help.stdout, "  CssCounts: object");
        assert.include(help.stdout, "  CssFinding: object");
        assert.include(help.stdout, "  ScriptCounts: object");

        const rev1 = yield* runBinLeaf(["page", "inspect", pageDir, "--revision", "1"]);
        assert.strictEqual(rev1.exitCode, 0, rev1.stderr);
        const rev1Report = JSON.parse(rev1.stdout) as PageInspectionReport;
        assert.strictEqual(rev1Report.basis.revision, 1);
        assert.deepStrictEqual(rev1Report.css.page, savedReport.css.page);

        // Piped to `head -c 32` exits 0 quietly (EPIPE handled by writeFdLine).
        const pipeHandle = yield* spawner.spawn(
          ChildProcess.make(
            "bash",
            [
              "-c",
              `set -o pipefail; ${JSON.stringify(binLeaf)} page inspect ${JSON.stringify(pageDir)} | head -c 32`,
            ],
            { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
          ),
        );
        const [pipeOut, pipeErr, pipeStatus] = yield* Effect.all(
          [
            collectStreamText(pipeHandle.stdout),
            collectStreamText(pipeHandle.stderr),
            pipeHandle.exitStatus,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(pipeStatus._tag, "Exited", pipeErr);
        if (pipeStatus._tag === "Exited") {
          assert.strictEqual(Number(pipeStatus.code), 0, pipeErr);
        }
        assert.strictEqual(pipeErr, "");
        assert.isTrue(pipeOut.startsWith('{"basis":'));

        // Missing stylesheet through production bin/leaf emits structured findings JSON.
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          leafPage(
            "Broken",
            '<p id="p">Broken</p>',
            '<link rel="stylesheet" href="page/missing.css">',
          ),
        );
        const refused = yield* runBinLeaf(["page", "inspect", pageDir]);
        assert.strictEqual(refused.exitCode, 1);
        const refusal = JSON.parse(refused.stdout) as {
          readonly error: string;
          readonly findings: ReadonlyArray<{
            readonly code: string;
            readonly severity: string;
            readonly values: Readonly<Record<string, unknown>>;
          }>;
        };
        assert.include(refusal.error, "missing.css");
        assert.deepStrictEqual(refusal.findings, [
          {
            code: "dependency-unreadable",
            severity: "error",
            values: {
              file: "/page/missing.css",
              error: "No such file or directory",
            },
          },
        ]);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "matches Python `inspect_artifact` on real examples/ and docs/ pages (saved source and --revision 1)",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* pluginRoot();
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        const fixtures = [
          "examples/data-explorer.html",
          "examples/developer/fleet.html",
          "docs/index.html",
        ];

        const scratch = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-inspect-parity-",
        });

        const pyScript = `
import json, sys
from pathlib import Path
from leaf_dev.page_fixtures import leaf_in_process, prepare_page, read_fixture
from leaf.serving.page_inspection import inspect_artifact
from leaf.source.revision_artifact import capture_artifact, read_artifact
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import read_page_registry

root = Path(sys.argv[1])
scratch = Path(sys.argv[2])
fixtures = json.loads(sys.argv[3])
out = []
for idx, rel in enumerate(fixtures):
    page = scratch / f"p{idx}"
    prepare_page(page, read_fixture(root / rel), leaf_in_process)
    doc = SourceDocument((page / "index.html").read_bytes().decode("utf-8"))
    vocab = read_page_registry(page)
    assert vocab is not None
    out.append({
        "fixture": rel,
        "pageDir": str(page),
        "saved": inspect_artifact(capture_artifact(page, doc, vocab.registry), None),
        "r1": inspect_artifact(read_artifact(page, 1), 1),
    })
print(json.dumps(out))
`;
        const handle = yield* spawner.spawn(
          ChildProcess.make(
            "uv",
            [
              "run",
              "--frozen",
              "python",
              "-c",
              pyScript,
              root,
              scratch,
              JSON.stringify(fixtures),
            ],
            {
              cwd: root,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            },
          ),
        );
        const [pyStdout, pyStderr, status] = yield* Effect.all(
          [
            collectStreamText(handle.stdout),
            collectStreamText(handle.stderr),
            handle.exitStatus,
          ],
          { concurrency: "unbounded" },
        );
        assert.strictEqual(status._tag, "Exited", pyStderr);
        if (status._tag === "Exited") {
          assert.strictEqual(Number(status.code), 0, pyStderr);
        }

        const cases = JSON.parse(pyStdout) as ReadonlyArray<{
          readonly fixture: string;
          readonly pageDir: string;
          readonly saved: PageInspectionReport;
          readonly r1: PageInspectionReport;
        }>;

        for (const entry of cases) {
          for (const [label, rev, expected] of [
            ["saved", undefined, entry.saved],
            ["r1", 1, entry.r1],
          ] as const) {
            const actual = yield* inspectPage(entry.pageDir, rev).pipe(
              Effect.provide(FileLock.layer),
            );
            const ctx = `${entry.fixture} (${label})`;
            assert.deepStrictEqual(actual.basis, expected.basis, ctx);
            assert.deepStrictEqual(actual.page_widgets, expected.page_widgets, ctx);
            assert.deepStrictEqual(actual.javascript, expected.javascript, ctx);
            assert.deepStrictEqual(actual.words, expected.words, ctx);
            assert.deepStrictEqual(actual.css.page, expected.css.page, ctx);
            assert.deepStrictEqual(actual.css.coverage, expected.css.coverage, ctx);
            assert.deepStrictEqual(
              actual.css.sources.filter((s) => s.owner === "page"),
              expected.css.sources.filter((s) => s.owner === "page"),
              ctx,
            );
            assert.strictEqual(actual.css.layer.rules, expected.css.layer.rules, ctx);
            assert.strictEqual(
              actual.css.layer.declarations,
              expected.css.layer.declarations,
              ctx,
            );
            assert.strictEqual(
              actual.css.layer.important,
              expected.css.layer.important,
              ctx,
            );
            assert.strictEqual(
              actual.css.layer.inline_styles,
              expected.css.layer.inline_styles,
              ctx,
            );
            assert.isAtMost(
              Math.abs(actual.css.layer.bytes - expected.css.layer.bytes),
              64,
              ctx,
            );
          }
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { timeout: 60_000 },
  );
});
