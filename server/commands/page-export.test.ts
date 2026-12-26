import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { DRAFTS_RECORD } from "../serving/drafts";
import { FILE_BINDINGS_RECORD } from "../source/file-bindings";
import { DRAFTS_FILE, FILE_BINDINGS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { shapedPath } from "../storage/records";
import { runMainCli } from "./cli-test-helpers";

const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const made = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-cli-" });
  const root = yield* fs.realPath(made);
  const env = {
    HOME: root,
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
      yield* leaf("page", "init", at("p"), "--package", "~/kit");
      yield* fs.writeFileString(
        at("p/index.html"),
        '<!doctype html><html lang="en"><head><title>P</title></head><body><main><lf-far id="far"></lf-far></main></body></html>',
      );
      const { answer, exitCode } = yield* leaf(
        "page",
        "export",
        at("p"),
        "--draft",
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
    "`page export --draft` refuses --version and invalid source without replacing the output file",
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

        const both = yield* leaf(
          "page",
          "export",
          at("p"),
          "--out",
          output,
          "--draft",
          "--version",
          "1",
        );
        assert.notStrictEqual(both.exitCode, 0);
        assert.include(both.answer.error, "--draft");
        assert.include(both.answer.error, "--version");
        assert.strictEqual(
          yield* fs.readFileString(output),
          "Keep the existing export",
        );

        yield* fs.writeFileString(
          source,
          "<main><lf-no-such-widget></lf-no-such-widget></main>",
        );
        const invalid = yield* leaf(
          "page",
          "export",
          at("p"),
          "--out",
          output,
          "--draft",
        );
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

  it.live("`page check` names a drafts store another Leaf version kept", () =>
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
  );
});
