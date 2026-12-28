import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, Result } from "effect";
import { Base64 } from "effect/encoding";
import { decodeExportBundle } from "../pages/export-test-helpers";
import { FileLock } from "../platform/file-lock";
import { SCRUBBED_ENV } from "../platform/launcher-test-helpers";
import { makeServingTestLayer } from "../records/contract-test-helpers";
import { readEvents } from "../records/events";
import { appendRawRecord } from "../records/test-helpers";
import { startPageServer } from "../serving/page-server";
import { SERVICE } from "../serving/service-record";
import { DRAFTS_RECORD } from "../serving/drafts";
import { FILE_BINDINGS_RECORD } from "../source/file-bindings";
import { apiReq } from "../source/journey-test-helpers";
import { versionRevisions } from "../source/revisions";
import {
  DRAFTS_FILE,
  FILE_BINDINGS_FILE,
  KERNEL_PROTOCOL,
  canonicalPath,
} from "../storage/files";
import { shapedPath } from "../storage/records";
import {
  relPkg,
  runMainCli,
  runMainCliWithStdin,
  runMainProcess,
} from "./cli-test-helpers";

const leafPage = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head>` +
  `<body><main class="layout-column">${body}</main></body></html>`;

const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const made = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-cli-" });
  const root = yield* fs.realPath(made);
  const env: Record<string, string | undefined> = {
    ...SCRUBBED_ENV,
    HOME: root,
    XDG_STATE_HOME: pathService.join(root, "state"),
    LEAF_STDERR_APART: "0",
    LEAF_RENDER_PASS: "off",
  };
  const leaf = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
    const { exitCode, stderr, stdout } = yield* runMainCli(args, { env });
    assert.strictEqual(stderr, "");
    return { exitCode, answer: JSON.parse(stdout) };
  });
  return { at: (rel: string) => pathService.join(root, rel), env, fs, leaf, root };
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

  it.live("changing packages before index.html is written leaves nothing to mend", () =>
    Effect.gen(function* () {
      const { at, leaf } = yield* workspace;
      yield* leaf("page", "init", at("p"));
      const { answer, exitCode } = yield* leaf(
        ...["page", "init", at("p"), "--package", "diagram"],
      );
      assert.strictEqual(exitCode, 0);
      assert.deepStrictEqual(answer, { page: at("p"), packages: ["diagram"] });
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a record that isn't JSON is refused by its path", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      yield* leaf("page", "init", at("p"));
      const record = SERVICE.file(at("p/service.json"), yield* Path.Path);
      yield* fs.writeFileString(record, "{");
      const { answer, exitCode } = yield* leaf("server", "stop", at("p"));
      assert.strictEqual(exitCode, 1);
      assert.include(answer.error, `${record} is not a JSON record`);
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
      const read = yield* leaf("page", "state", at("p/index.html"));
      assert.strictEqual(read.exitCode, 0);
      assert.strictEqual(read.answer.page, at("p"));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page media` copies every file it was given, or answers and copies none",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        yield* leaf("page", "init", at("p"));
        yield* fs.writeFileString(at("a.png"), "x");
        yield* fs.makeDirectory(at("d.png"));
        for (const wrong of ["none.png", "d.png", "a.png/b.png"]) {
          const refused = yield* leaf("page", "media", at("p"), at("a.png"), at(wrong));
          assert.strictEqual(refused.exitCode, 2);
          assert.include(refused.answer.error, at(wrong));
          assert.isFalse(yield* fs.exists(at("p/media")));
        }
        const copied = yield* leaf("page", "media", at("p"), at("a.png"));
        assert.strictEqual(copied.exitCode, 0);
        assert.strictEqual(copied.answer.files[0].source, at("a.png"));
        assert.isTrue(yield* fs.exists(at(`p${copied.answer.files[0].path}`)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page check` finds the missing picture that a page's data names", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      yield* leaf("page", "init", at("p"));
      yield* fs.writeFileString(
        at("p/index.html"),
        '<!doctype html><html lang="en"><head><title>T</title></head>' +
          '<body><main><h1 id="t">T</h1></main></body></html>',
      );
      const picture = {
        description: "One picture.",
        schema: { type: "string" },
        resources: ["@"],
      };
      yield* fs.makeDirectory(at("p/page"));
      yield* fs.writeFileString(
        at("p/page/registry.json"),
        JSON.stringify({ $data: { contracts: { picture } } }),
      );
      yield* fs.writeFileString(at("a.png"), "x");
      const copied = yield* leaf("page", "media", at("p"), at("a.png"));
      const ref = copied.answer.files[0].path;
      const text = JSON.stringify(ref);
      yield* leaf(
        ...["data", "set", at("p"), "shot", "--contract", "picture", "--text", text],
      );
      yield* fs.remove(at(`p${ref}`));
      const { answer, exitCode } = yield* leaf("page", "check", at("p"));
      assert.strictEqual(exitCode, 1);
      assert.deepStrictEqual(answer.findings, [
        { code: "missing-media", severity: "error", values: { ref } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("a command given a file where a folder belongs answers with that path", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      yield* fs.writeFileString(at("f"), "x");
      for (const args of [
        ["page", "init", at("f")],
        ["page", "init", at("f/p")],
        ["package", "init", at("f/kit")],
      ]) {
        const { answer, exitCode } = yield* leaf(...args);
        assert.strictEqual(exitCode, 1);
        assert.include(answer.error, at("f"));
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page export` onto a folder is refused before the page is read", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      yield* leaf("page", "init", at("p"));
      yield* fs.makeDirectory(at("d"));
      assert.deepStrictEqual(yield* leaf("page", "export", at("p"), "--out", at("d")), {
        exitCode: 2,
        answer: {
          error: `${at("d")} is a directory; name the file to write`,
          findings: [],
        },
      });
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page export --runtime` names what the file still loads from a server", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      const far = "https://cdn.example/far.js";
      const kit = at("kit");
      const widget = `${kit}/widgets/lf-far.js`;
      yield* leaf("package", "init", kit, "--widget", "lf-far");
      yield* fs.writeFileString(
        widget,
        `import "${far}";\n${yield* fs.readFileString(widget)}`,
      );
      yield* leaf("page", "init", at("p"), "--package", relPkg(yield* Path.Path, kit));
      yield* fs.writeFileString(
        at("p/index.html"),
        '<!doctype html><html lang="en"><head><title>P</title></head><body><main><lf-far id="far"></lf-far></main></body></html>',
      );
      const { answer, exitCode } = yield* leaf(
        "page",
        "export",
        at("p"),
        "--runtime",
        "--out",
        at("p.html"),
      );
      assert.strictEqual(exitCode, 0, answer.error);
      assert.deepStrictEqual(
        answer.findings.map(({ code, values }: Record<string, unknown>) => [
          code,
          values,
        ]),
        [["layer-import-remote", { file: "/widgets/lf-far.js", specifier: far }]],
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page init` keeps a package named twice once", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      const args = ["reading", "diff", "reading"].flatMap((name) => [
        "--package",
        name,
      ]);
      const { answer } = yield* leaf("page", "init", at("p"), ...args);
      assert.deepStrictEqual(answer.packages, ["reading", "diff"]);
      yield* fs.writeFileString(at("p/index.html"), "<p>x");
      assert.strictEqual((yield* leaf("page", "state", at("p"))).exitCode, 0);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page init` keeps a layer record it can't read until packages are named",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        yield* leaf("page", "init", at("p"), "--package", "reading");
        const record = at("p/layer.json");
        const listless = (yield* fs.readFileString(record)).replace(
          /\[[^]*\]/,
          '"reading"',
        );
        for (const broken of ["{", listless]) {
          yield* fs.writeFileString(record, broken);
          const refused = yield* leaf("page", "init", at("p"));
          assert.strictEqual(refused.exitCode, 1);
          assert.include(refused.answer.error, record);
          assert.strictEqual(yield* fs.readFileString(record), broken);
          const named = yield* leaf("page", "init", at("p"), "--package", "reading");
          assert.deepStrictEqual(named.answer.packages, ["reading"]);
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page init` refuses an empty package name, and a package `package check` refuses",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        const empty = yield* leaf("page", "init", at("p"), "--package", "");
        assert.strictEqual(empty.exitCode, 2);
        assert.strictEqual(empty.answer.error, "--package selections cannot be empty");
        assert.isFalse(yield* fs.exists(at("p")));

        yield* fs.makeDirectory(at("kit/widgets"), { recursive: true });
        yield* fs.writeFileString(at("kit/widgets/lf-stray.js"), "export {}");
        const kit = `./${(yield* Path.Path).relative(process.cwd(), at("kit"))}`;
        const stray = yield* leaf("page", "init", at("p"), "--package", kit);
        assert.strictEqual(stray.exitCode, 1);
        assert.include(stray.answer.error, "nothing loads these modules");
        assert.include(stray.answer.error, "widgets/lf-stray.js");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page init` names the package's file where a declaration is wrong", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      yield* fs.makeDirectory(at("kit"));
      yield* fs.writeFileString(at("kit/registry.json"), '{"lf-hello": {"nope": 1}}');
      const kit = `./${(yield* Path.Path).relative(process.cwd(), at("kit"))}`;
      const { answer, exitCode } = yield* leaf(
        "page",
        "init",
        at("p"),
        "--package",
        kit,
      );
      assert.strictEqual(exitCode, 1);
      assert.include(answer.error, "kit/registry.json");
      assert.notInclude(answer.error, "layer.json");
      assert.isFalse(yield* fs.exists(at("p")));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page export` refuses an unstamped version without replacing an existing output file",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        yield* leaf("page", "init", at("p"), "--package", "reading");
        yield* fs.writeFileString(
          at("p/index.html"),
          '<!doctype html><html lang="en"><head><title>Export</title></head><body><main><section id="s"><h2>Plan</h2><p>Body.</p></section></main></body></html>',
        );
        const stamped = yield* leaf("page", "stamp", at("p"), "--text", "v1");
        assert.strictEqual(stamped.exitCode, 0, stamped.answer.error);
        const output = at("offline.html");
        yield* fs.writeFileString(output, "Keep the existing export");
        const refused = yield* leaf(
          "page",
          "export",
          at("p"),
          "--version",
          "9",
          "--out",
          output,
        );
        assert.notStrictEqual(refused.exitCode, 0);
        assert.include(refused.answer.error, "v9 is not stamped");
        assert.strictEqual(
          yield* fs.readFileString(output),
          "Keep the existing export",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("`page export` refuses server-dependent live <lf-sample> pages", () =>
    Effect.gen(function* () {
      const { at, fs, leaf } = yield* workspace;
      yield* leaf("page", "init", at("p"), "--package", "reading");
      yield* fs.writeFileString(
        at("p/index.html"),
        '<!doctype html><html lang="en"><head><title>Live sample</title></head><body><main><lf-sample id="practice" label="practice"><template id="practice-source" data-sample><h1>Child</h1></template></lf-sample></main></body></html>',
      );
      const stamped = yield* leaf("page", "stamp", at("p"), "--text", "v1");
      assert.strictEqual(stamped.exitCode, 0, stamped.answer.error);
      const output = at("offline.html");
      const refused = yield* leaf("page", "export", at("p"), "--out", output);
      assert.notStrictEqual(refused.exitCode, 0);
      assert.include(refused.answer.error, "Live samples need a server");
      assert.isFalse(yield* fs.exists(output));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page export` refuses invalid source without replacing the output file",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        yield* leaf("page", "init", at("p"), "--package", "reading");
        const source = at("p/index.html");
        yield* fs.writeFileString(
          source,
          '<!doctype html><html lang="en"><head><title>Draft</title></head><body><main><section id="s"><h2>Plan</h2><p>Body.</p></section></main></body></html>',
        );
        const stamped = yield* leaf("page", "stamp", at("p"), "--text", "v1");
        assert.strictEqual(stamped.exitCode, 0, stamped.answer.error);
        const output = at("offline.html");
        yield* fs.writeFileString(output, "Keep the existing export");

        yield* fs.writeFileString(
          source,
          "<main><lf-no-such-widget></lf-no-such-widget></main>",
        );
        const invalid = yield* leaf("page", "export", at("p"), "--out", output);
        assert.notStrictEqual(invalid.exitCode, 0);
        assert.include(invalid.answer.error, "lf-no-such-widget");
        assert.strictEqual(
          yield* fs.readFileString(output),
          "Keep the existing export",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page init` reports malformed current source after re-vendoring from an older protocol",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        yield* leaf("page", "init", at("p"));
        yield* fs.writeFileString(
          at("p/index.html"),
          '<!doctype html><html lang="en"><head><title>T</title></head><body><main>' +
            '<section id="plan"><p>First.</p></section><p id="plan">Duplicate.</p>' +
            "</main></body></html>",
        );
        const layerPath = at("p/layer.json");
        const record = JSON.parse(yield* fs.readFileString(layerPath)) as Record<
          string,
          unknown
        >;
        yield* fs.writeFileString(
          layerPath,
          JSON.stringify({ ...record, format: `leaf-layer/${KERNEL_PROTOCOL - 1}` }),
        );
        const { answer, exitCode } = yield* leaf("page", "init", at("p"));
        assert.strictEqual(exitCode, 0);
        const rendered = JSON.stringify(answer);
        assert.include(rendered, "index.html will not activate until");
        assert.include(rendered, "duplicate id");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page check` names a drafts store another Leaf version kept",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        const pageDir = at("p");
        yield* leaf("page", "init", pageDir);
        yield* fs.writeFileString(
          at("p/index.html"),
          '<!doctype html><html lang="en"><head><title>Notes</title></head>' +
            '<body><main><h1 id="t">Notes</h1><p>Ship Tuesday.</p></main></body></html>',
        );
        yield* DRAFTS_RECORD.write(at(`p/${DRAFTS_FILE}`), {
          store: "s",
          version: 0,
          drafts: {},
          cancelled: {},
        });
        const pathService = yield* Path.Path;
        yield* fs.writeFileString(
          shapedPath(at(`p/${FILE_BINDINGS_FILE}`), 999, pathService),
          JSON.stringify({
            format: `leaf-${FILE_BINDINGS_RECORD.kind}/999`,
            bindings: {},
          }),
        );

        const advised = () =>
          leaf("page", "check", pageDir).pipe(
            Effect.map(({ answer, exitCode }) => {
              assert.strictEqual(exitCode, 0);
              return (
                answer.findings as ReadonlyArray<{
                  readonly code: string;
                  readonly text: string;
                }>
              )
                .filter((f) => f.code === "other-version-drafts")
                .map((f) => f.text);
            }),
          );

        assert.deepStrictEqual(yield* advised(), []);

        const otherDrafts = shapedPath(at(`p/${DRAFTS_FILE}`), 999, pathService);
        yield* fs.writeFileString(
          otherDrafts,
          JSON.stringify({ format: `leaf-${DRAFTS_RECORD.kind}/999`, store: "s" }),
        );
        const notes = yield* advised();
        assert.strictEqual(notes.length, 1);
        assert.include(notes[0]!, otherDrafts);
        assert.include(notes[0]!, "tell the user where they are");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );

  it.live(
    "`page export --runtime` omits neighboring pages and their access key",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, leaf } = yield* workspace;
        const exportedPage = at("exported");
        yield* leaf("page", "init", "--no-packages", exportedPage);
        yield* fs.writeFileString(
          at("exported/index.html"),
          leafPage("Exported record", "<h1>Exported record</h1>"),
        );
        const neighbor = at("state/leaf/pages/private-neighbor");
        yield* leaf("page", "init", neighbor);
        const title = "Private neighboring page";
        yield* fs.writeFileString(
          `${neighbor}/index.html`,
          leafPage(title, `<h1>${title}</h1>`),
        );
        const started = yield* Effect.acquireRelease(
          leaf("server", "start", neighbor).pipe(Effect.scoped),
          () =>
            runMainCli(["server", "stop", neighbor], { env }).pipe(
              Effect.scoped,
              Effect.ignore,
            ),
        );
        assert.strictEqual(started.exitCode, 0, JSON.stringify(started.answer));
        const key = new URL(started.answer.url as string).searchParams.get("t");
        assert.isString(key);

        const output = at("offline.html");
        const exported = yield* leaf(
          "page",
          "export",
          exportedPage,
          "--out",
          output,
          "--runtime",
        );
        assert.strictEqual(exported.exitCode, 0, JSON.stringify(exported.answer));
        const html = yield* fs.readFileString(output);
        assert.notInclude(html, key!);
        assert.notInclude(html, title);
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );

  it.live(
    "`page export --runtime` holds the saved source or the version asked for",
    () =>
      Effect.gen(function* () {
        const { at, fs, leaf } = yield* workspace;
        const pageDir = at("p");
        yield* leaf("page", "init", "--no-packages", pageDir);
        const sourcePath = at("p/index.html");
        yield* fs.writeFileString(
          sourcePath,
          leafPage("Export", '<h1 id="export-heading">First</h1>'),
        );
        const output = at("offline.html");
        const baseArgs = ["page", "export", pageDir, "--out", output, "--runtime"];

        const first = yield* leaf(...baseArgs);
        assert.strictEqual(first.exitCode, 0, JSON.stringify(first.answer));
        assert.isNull(first.answer.version);
        assert.strictEqual(first.answer.revision, 1);
        assert.include(
          yield* fs.readFileString(output),
          '<h1 id="export-heading">First</h1>',
        );
        assert.deepStrictEqual(versionRevisions(yield* readEvents(pageDir)), new Map());

        yield* leaf("page", "stamp", pageDir, "--text", "first");
        yield* fs.writeFileString(
          sourcePath,
          (yield* fs.readFileString(sourcePath)).replace(">First</h1>", ">Second</h1>"),
        );

        const stamped = yield* leaf(...baseArgs, "--version", "1");
        assert.strictEqual(stamped.exitCode, 0, JSON.stringify(stamped.answer));
        assert.strictEqual(stamped.answer.version, 1);
        assert.strictEqual(stamped.answer.revision, first.answer.revision);
        assert.include(
          yield* fs.readFileString(output),
          '<h1 id="export-heading">First</h1>',
        );

        const draft = yield* leaf(...baseArgs);
        assert.strictEqual(draft.exitCode, 0, JSON.stringify(draft.answer));
        assert.isNull(draft.answer.version);
        assert.isAbove(
          draft.answer.revision as number,
          first.answer.revision as number,
        );
        assert.include(
          yield* fs.readFileString(output),
          '<h1 id="export-heading">Second</h1>',
        );
        assert.deepStrictEqual(
          versionRevisions(yield* readEvents(pageDir)),
          new Map([[1, 1]]),
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page export --runtime` holds each data value once, packed in the bundle",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, leaf } = yield* workspace;
        const pageDir = at("p");
        yield* leaf("page", "init", "--package", "diff", pageDir);
        yield* fs.writeFileString(
          at("p/index.html"),
          leafPage(
            "Data once",
            '<lf-text-document id="notes" source="notes" label="notes.md"></lf-text-document>' +
              '<lf-diff id="patch" source="review-patch"></lf-diff>',
          ),
        );
        yield* leaf("page", "stamp", pageDir, "--text", "t");
        yield* leaf(
          "data",
          "set",
          pageDir,
          "notes",
          "--text=NOTES_SENTINEL\n",
          "--raw",
        );
        const patch =
          "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n" +
          "@@ -1 +1 @@\n-PATCH_SENTINEL_OLD\n+PATCH_SENTINEL_NEW\n";
        const manifestRes = yield* runMainCliWithStdin(
          ["package", "run", "diff", "patch_manifest.ts"],
          patch,
          { env },
        );
        assert.strictEqual(manifestRes.exitCode, 0, manifestRes.stderr);
        const setPatch = yield* runMainCliWithStdin(
          ["data", "set", pageDir, "review-patch", "--file", "-"],
          manifestRes.stdout,
          { env },
        );
        assert.strictEqual(setPatch.exitCode, 0, setPatch.stderr);

        const output = at("data.html");
        const exportedRes = yield* leaf(
          "page",
          "export",
          pageDir,
          "--out",
          output,
          "--runtime",
        );
        assert.strictEqual(exportedRes.exitCode, 0, JSON.stringify(exportedRes.answer));
        const exported = yield* fs.readFileString(output);
        const bundleJson = JSON.stringify(decodeExportBundle(exported));
        const countOf = (haystack: string, needle: string) =>
          haystack.split(needle).length - 1;
        for (const sentinel of ["NOTES_SENTINEL", "PATCH_SENTINEL_NEW"]) {
          assert.deepStrictEqual(
            [countOf(exported, sentinel), countOf(bundleJson, sentinel)],
            [0, 1],
            sentinel,
          );
        }
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "`page export --runtime` keeps page decisions and data while stripping all conversation, attachments, tasks, changelogs, and session cwd",
    () =>
      Effect.gen(function* () {
        const { at, env, fs, leaf, root } = yield* workspace;
        const pageDir = at("p");
        const decisions =
          '<lf-group id="decisions" label="Which ones?">' +
          '<lf-options id="picks"><lf-option id="first">First</lf-option>' +
          '<lf-option id="second">Second</lf-option></lf-options>' +
          '<lf-options id="taken-back"><lf-option id="keep">Keep</lf-option>' +
          '<lf-option id="drop">Drop</lf-option></lf-options></lf-group>';
        const pageNotes =
          '<lf-text-document id="notes" source="page-notes" label="notes.md"></lf-text-document>';

        yield* leaf("page", "init", "--no-packages", pageDir);
        const canonDir = yield* canonicalPath(pageDir);
        const sourcePath = `${canonDir}/index.html`;
        yield* fs.writeFileString(
          sourcePath,
          leafPage(
            "Decisions",
            `<h1>Decisions</h1><p id="passage">Words QUOTEDWORD here.</p>${decisions}${pageNotes}`,
          ),
        );

        const claimEnv = {
          ...env,
          CLAUDE_CODE_SESSION_ID: "export-privacy-session",
          CLAUDE_PID: String(process.pid),
        };
        const claimed = yield* runMainProcess(["page", "claim", canonDir], {
          cwd: root,
          env: claimEnv,
        });
        assert.strictEqual(claimed.exitCode, 0, claimed.stdout + claimed.stderr);
        yield* leaf("page", "stamp", canonDir, "--text", "FIRSTCHANGELOGWORD");

        const server = yield* startPageServer({ pageDir: canonDir }).pipe(
          Effect.provide(makeServingTestLayer(at("state"), claimEnv)),
        );
        const post = (event: Readonly<Record<string, unknown>>) =>
          apiReq(server, "/api/event", event).pipe(
            Effect.map(({ status, text }) => {
              const body = JSON.parse(text) as {
                readonly ok?: boolean;
                readonly event?: { readonly id: string };
              };
              assert.strictEqual(status, 200, text);
              assert.isTrue(body.ok);
              return body.event!;
            }),
          );

        const attachment = at("evidence.svg");
        yield* fs.writeFileString(
          attachment,
          '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">' +
            "<text>ATTACHMENTWORD</text></svg>",
        );
        const mediaRes = yield* leaf("page", "media", canonDir, attachment);
        assert.strictEqual(mediaRes.exitCode, 0, JSON.stringify(mediaRes.answer));
        const attached = mediaRes.answer.files[0].path as string;

        const choice = {
          kind: "action",
          author: "user",
          revision: 1,
          verb: "choose",
          answered: true,
        };
        const chosen = yield* post({
          ...choice,
          widget: "picks",
          detail: { value: ["second"] },
        });
        const withdrawal = yield* post({
          ...choice,
          widget: "taken-back",
          detail: { value: ["drop"] },
        });
        yield* post({
          kind: "undo",
          author: "user",
          undoes: withdrawal.id,
          answered: false,
        });
        const comment = yield* post({
          kind: "comment",
          author: "user",
          revision: 1,
          text: `COMMENTWORD ![ALTWORD](${attached})`,
          anchor: { element: "passage", quote: "QUOTEDWORD" },
        });

        yield* appendRawRecord(canonDir, {
          kind: "reply",
          author: "agent",
          attention: false,
          revision: 1,
          parent: comment.id,
          text:
            "REPLYWORD\n\n" +
            '<lf-options id="reply-choice"><lf-option id="yes">OPTIONWORD' +
            '</lf-option><lf-option id="PICKWORD">No</lf-option></lf-options>' +
            '<lf-text-document id="in-thread" source="thread-notes" label="notes.md">' +
            "</lf-text-document>",
        });
        yield* leaf(
          "data",
          "set",
          canonDir,
          "thread-notes",
          "--text=BOUNDINTHREADWORD\n",
          "--raw",
        );
        yield* leaf(
          "data",
          "set",
          canonDir,
          "page-notes",
          "--text=PAGEDATAWORD\n",
          "--raw",
        );
        yield* post({
          ...choice,
          widget: "reply-choice",
          detail: { value: ["PICKWORD"] },
        });
        yield* appendRawRecord(canonDir, {
          kind: "thread_title",
          author: "agent",
          attention: false,
          thread: comment.id,
          title: "TITLEWORD",
        });
        const ownTask = yield* appendRawRecord(canonDir, {
          kind: "task",
          author: "agent",
          attention: false,
          subject: { kind: "page" },
          title: "TODOWORD",
        });
        yield* appendRawRecord(canonDir, {
          kind: "start",
          author: "agent",
          attention: false,
          item: ownTask.id,
          text: "STATUSWORD",
        });

        yield* fs.writeFileString(
          sourcePath,
          leafPage("Decisions", `<h1>Decisions</h1>${decisions}${pageNotes}`),
        );
        yield* leaf("page", "stamp", canonDir, "--text", "SECONDCHANGELOGWORD");

        const words = [
          "QUOTEDWORD",
          "COMMENTWORD",
          "ALTWORD",
          "REPLYWORD",
          "OPTIONWORD",
          "PICKWORD",
          "BOUNDINTHREADWORD",
          "TITLEWORD",
          "TODOWORD",
          "STATUSWORD",
          "FIRSTCHANGELOGWORD",
          "SECONDCHANGELOGWORD",
          root,
          attached,
        ];
        const stateRes = yield* apiReq(server, "/api/state");
        assert.strictEqual(stateRes.status, 200);
        const served = stateRes.text;
        assert.deepStrictEqual(
          words.filter((w) => !served.includes(w)),
          [],
        );

        const out = at("shared.html");
        const exportedRes = yield* leaf(
          "page",
          "export",
          canonDir,
          "--out",
          out,
          "--runtime",
        );
        assert.strictEqual(exportedRes.exitCode, 0, JSON.stringify(exportedRes.answer));
        const exported = yield* fs.readFileString(out);
        const bundle = decodeExportBundle(exported);
        const decoder = new TextDecoder();
        const decodedResources = Object.values(bundle.resources)
          .filter(
            (r): r is { readonly mime: string; readonly base64: string } =>
              typeof r.base64 === "string",
          )
          .map((r) => decoder.decode(Result.getOrThrow(Base64.decode(r.base64))));
        const held = [exported, JSON.stringify(bundle), ...decodedResources].join("\n");
        assert.deepStrictEqual(
          [...words, "ATTACHMENTWORD"].filter((w) => held.includes(w)),
          [],
        );
        assert.include(held, "PAGEDATAWORD");

        const marker =
          /<script\b[^>]*\bdata-lf-offline\b[^>]*>([\s\S]*?)<\/script>/.exec(
            bundle.document,
          );
        assert.isNotNull(marker);
        const offlineState = JSON.parse(marker![1]!).state;
        const view2 = offlineState.browser.views["2"];
        assert.deepStrictEqual(view2.document.projection.desired, [chosen.id]);
        assert.deepStrictEqual(view2.thread.threads, []);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)),
      ),
  );
});
