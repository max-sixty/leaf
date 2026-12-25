/**
 * End-to-end contract tests for `packages/diff/scripts/patch_manifest.ts`
 * invoked through `leaf package run diff patch_manifest.ts` and persisted via
 * `leaf data set` (`unified-diff` data contract).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import diffPatchCases from "../../tests/diff_patch_cases.json";
import { LiveAgentsLayer } from "../agents/live-layer";
import { cmdInit } from "../pages/vendoring";
import { cmdDataSet } from "../records/page-data";
import { cmdStamp } from "../records/stamping";
import { readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import { canonicalPath } from "../storage/files";
import { STDIN_PIPED_ENV } from "../platform/util";
import { collectStreamText, getMainTs } from "./cli-test-helpers";

interface ManifestEntry {
  readonly path: string;
  readonly patch: string;
  readonly before?: string;
}

interface PatchManifest {
  readonly files: ReadonlyArray<ManifestEntry>;
}

const encoder = new TextEncoder();

const runProcess = (
  cmd: string,
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly extendEnv?: boolean;
    readonly stdin?: string;
  },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(cmd, args, {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options?.env !== undefined
          ? { env: options.env, extendEnv: options.extendEnv ?? true }
          : {}),
        stdin:
          options?.stdin === undefined
            ? "ignore"
            : Stream.make(encoder.encode(options.stdin)),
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

const runLeaf = (
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly extendEnv?: boolean;
    readonly stdin?: string;
  },
) =>
  Effect.gen(function* () {
    const mainTs = yield* getMainTs;
    const mergedEnv =
      options?.stdin !== undefined
        ? { [STDIN_PIPED_ENV]: "1", ...options.env }
        : options?.env;
    return yield* runProcess(process.execPath, ["--no-install", mainTs, ...args], {
      ...options,
      ...(mergedEnv !== undefined ? { env: mergedEnv } : {}),
    });
  });

const runPatchManifest = (
  patch: string,
  options?: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly extendEnv?: boolean;
    readonly args?: ReadonlyArray<string>;
  },
) =>
  Effect.gen(function* () {
    const ran = yield* runLeaf(
      ["package", "run", "diff", "patch_manifest.ts", ...(options?.args ?? [])],
      {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options?.env !== undefined ? { env: options.env } : {}),
        ...(options?.extendEnv !== undefined
          ? { extendEnv: options.extendEnv }
          : {}),
        ...(options?.args === undefined || options.args.length === 0
          ? { stdin: patch }
          : {}),
      },
    );
    assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
    return JSON.parse(ran.stdout) as PatchManifest;
  });

const runGit = (cwd: string, ...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const ran = yield* runProcess("git", ["-C", cwd, ...args]);
    assert.strictEqual(ran.exitCode, 0, ran.stderr || ran.stdout);
    return ran.stdout;
  });

const makeLiveLayer = (stateHome: string) =>
  LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "patch-manifest-test",
          LEAF_AGENT: "Tester",
        }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );

const readPageData = Effect.fnUntraced(function* (pageDir: string) {
  const candidate = yield* readPageCandidate(pageDir);
  return yield* readData(pageDir, candidate?.registry ?? null);
});

const makeDiffPage = Effect.fnUntraced(function* (
  dir: string,
  sourceId: string,
  name = "page",
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = pathService.join(dir, name);
  yield* cmdInit(pageDir, { selected: ["default", "diff"] });
  yield* fs.writeFileString(
    pathService.join(pageDir, "index.html"),
    `<!doctype html><html lang="en"><head><title>Diff</title></head><body><main>` +
      `<lf-diff id="diff-view" source="${sourceId}"></lf-diff></main></body></html>`,
  );
  yield* cmdStamp(pageDir, "v1");
  return yield* canonicalPath(pageDir);
});

describe("packages/diff/scripts/patch_manifest.ts", () => {
  it.live("pipes a multi-file Git patch into `leaf data set` with one row per file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-pipe-" });
      const stateHome = pathService.join(dir, "state");
      yield* fs.makeDirectory(stateHome, { recursive: true });
      const env = { XDG_STATE_HOME: stateHome };

      yield* Effect.gen(function* () {
        const pageDir = yield* makeDiffPage(dir, "review-patch");
        const patch = [
          "diff --git a/app.py b/app.py",
          "--- a/app.py",
          "+++ b/app.py",
          "@@ -1,2 +1,2 @@",
          " def run():",
          "-    return 1",
          "+    return 2",
          "diff --git a/old.py b/new.py",
          "similarity index 78%",
          "rename from old.py",
          "rename to new.py",
          "--- a/old.py",
          "+++ b/new.py",
          "@@ -1 +1 @@",
          "-OLD = True",
          "+NEW = True",
          "diff --git a/docs/old.md b/docs/new.md",
          "similarity index 100%",
          "rename from docs/old.md",
          "rename to docs/new.md",
          'diff --git "a/caf\\303\\2512026 notes.py" "b/caf\\303\\2512026 notes.py"',
          '--- "a/caf\\303\\2512026 notes.py"',
          '+++ "b/caf\\303\\2512026 notes.py"',
          "@@ -1 +1 @@",
          "-OLD = True",
          "+NEW = True",
          "diff --git a/src/second file.py b/src/second file.py",
          "--- a/src/second file.py\t",
          "+++ b/src/second file.py\t",
          "@@ -1 +1 @@",
          "-OLD = True",
          "+NEW = True",
          "",
        ].join("\n");

        const manifest = yield* runPatchManifest(patch, { cwd: dir, env });
        const setRes = yield* runLeaf(["data", "set", pageDir, "review-patch"], {
          env,
          stdin: JSON.stringify(manifest),
        });
        assert.strictEqual(setRes.exitCode, 0, setRes.stderr || setRes.stdout);

        const stored = yield* readPageData(pageDir);
        const value = stored.sources["review-patch"]!.value as PatchManifest;
        assert.deepStrictEqual(
          value.files.map((f) => f.path),
          [
            "app.py",
            "new.py",
            "docs/new.md",
            "café2026 notes.py",
            "src/second file.py",
          ],
        );
        for (const file of value.files) {
          assert.deepStrictEqual(Object.keys(file).sort(), ["patch", "path"]);
          assert.isTrue(file.patch.startsWith("diff --git "));
        }
      }).pipe(Effect.provide(makeLiveLayer(stateHome)));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("reads every `files` case in tests/diff_patch_cases.json alike", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-table-" });
      const fileCases = diffPatchCases.cases.filter(
        (c): c is { id: string; patch: string; files: Array<string> } =>
          "files" in c && Array.isArray(c.files),
      );
      assert.isAbove(fileCases.length, 0);

      yield* Effect.forEach(
        fileCases,
        Effect.fnUntraced(function* (patchCase) {
          const manifest = yield* runPatchManifest(patchCase.patch, { cwd: dir });
          assert.deepStrictEqual(
            manifest.files.map((f) => f.path),
            patchCase.files,
            patchCase.id,
          );
        }),
        { concurrency: 4, discard: true },
      );
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("keeps a changed line holding CR, U+2028, or U+2029 without splitting headers", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-sep-" });
      const held =
        "-a\rdiff --git a/no b/no\r+++ b/no\u2028rename to no\u2029GIT binary patch\u2028\n" +
        "+b\n";
      const patch = `diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n${held}`;
      const manifest = yield* runPatchManifest(patch, { cwd: dir });
      assert.deepStrictEqual(manifest, {
        files: [{ path: "a.txt", patch }],
      });
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("preserves raw evidence verbatim for the widget to judge", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-evidence-" });
      const patches = [
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+GIT binary patch\n",
        "diff --git a/old.py b/new.py\nsimilarity index 100%\nrename from old.py\nrename to new.py\n--- a/old.py\n+++ b/new.py\n-before\n+after\n",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before\n+after\n+lost\n",
        "diff --git a/app.py b/app.py\n@@ -1 +1 @@\n--- bogus-old\n+++ bogus-new\n",
        "diff --git a/app.py b/app.py\n--- a/other.py\n+++ b/other.py\n@@ -1 +1 @@\n-before\n+after\n",
        "diff --git a/new.py b/new.py\nnew file mode 100644\n--- /dev/null\n+++ b/new.py\n@@ -0,0 +3 @@\n+partial\n",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before\n+after\ndiff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before\n+after\n",
      ];
      for (const patchText of patches) {
        const manifest = yield* runPatchManifest(patchText, { cwd: dir });
        assert.strictEqual(
          manifest.files.map((f) => f.patch).join(""),
          patchText,
        );
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("captures native Git file operations (copies, renames, type changes, binary, empty) without invented hunks", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-native-" });
      const stateHome = pathService.join(dir, "state");
      const repository = pathService.join(dir, "native");
      yield* fs.makeDirectory(stateHome, { recursive: true });
      yield* fs.makeDirectory(repository, { recursive: true });

      yield* Effect.gen(function* () {
        yield* runGit(repository, "init", "-q");
        const copySource = encoder.encode(
          Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join(""),
        );
        const original: Readonly<Record<string, Uint8Array>> = {
          "mode.sh": encoder.encode("echo ready\n"),
          "binary.dat": encoder.encode("old\0blob\n"),
          "deleted-empty": new Uint8Array(0),
          "copy-source.txt": copySource,
          "old name.txt": encoder.encode("same text\n"),
          "old-mode.txt": encoder.encode("same mode\n"),
          "changed-type": encoder.encode("before\n"),
          "same-type-content": encoder.encode("target"),
          "binary-type": encoder.encode("old\0binary\n"),
        };
        for (const [name, content] of Object.entries(original)) {
          yield* fs.writeFile(pathService.join(repository, name), content);
        }
        yield* fs.symlink("old-target", pathService.join(repository, "removed-link"));
        yield* runGit(repository, "add", ".");
        yield* runGit(
          repository,
          "-c",
          "user.name=Leaf test",
          "-c",
          "user.email=leaf@example.invalid",
          "commit",
          "-qm",
          "Original",
        );

        for (const [name, target] of [
          ["changed-type", "new-target"],
          ["same-type-content", "target"],
          ["binary-type", "binary-target"],
        ] as const) {
          yield* fs.remove(pathService.join(repository, name));
          yield* fs.symlink(target, pathService.join(repository, name));
        }
        yield* fs.remove(pathService.join(repository, "removed-link"));
        yield* fs.writeFileString(
          pathService.join(repository, "removed-link"),
          "after\n",
        );
        yield* fs.chmod(pathService.join(repository, "mode.sh"), 0o755);
        yield* fs.writeFile(
          pathService.join(repository, "binary.dat"),
          encoder.encode("new\0blob\n"),
        );
        yield* fs.remove(pathService.join(repository, "deleted-empty"));
        yield* fs.writeFileString(pathService.join(repository, "added-empty"), "");
        yield* fs.writeFile(
          pathService.join(repository, "copy-pure.txt"),
          copySource,
        );
        yield* fs.writeFile(
          pathService.join(repository, "copy-edited.txt"),
          new Uint8Array([...copySource, ...encoder.encode("extra line\n")]),
        );
        yield* fs.rename(
          pathService.join(repository, "old name.txt"),
          pathService.join(repository, "new name.txt"),
        );
        yield* fs.rename(
          pathService.join(repository, "old-mode.txt"),
          pathService.join(repository, "new-mode.txt"),
        );
        yield* fs.chmod(pathService.join(repository, "new-mode.txt"), 0o755);
        yield* runGit(repository, "add", ".");

        const patch = yield* runGit(
          repository,
          "diff",
          "--cached",
          "-M",
          "-C",
          "--find-copies-harder",
        );
        const manifest = yield* runPatchManifest(patch, { cwd: dir });
        const files = new Map(manifest.files.map((f) => [f.path, f]));
        assert.deepStrictEqual(
          [...files.keys()].sort(),
          [
            "added-empty",
            "binary-type",
            "binary.dat",
            "changed-type",
            "copy-edited.txt",
            "copy-pure.txt",
            "mode.sh",
            "new name.txt",
            "new-mode.txt",
            "removed-link",
            "same-type-content",
          ],
        );
        for (const file of files.values()) {
          assert.deepStrictEqual(Object.keys(file).sort(), ["patch", "path"]);
        }
        assert.strictEqual(
          manifest.files.map((f) => f.patch).join(""),
          patch,
        );
        for (const p of [
          "changed-type",
          "same-type-content",
          "binary-type",
          "removed-link",
        ]) {
          assert.strictEqual(
            files.get(p)!.patch.split("diff --git ").length - 1,
            2,
            p,
          );
        }

        const opaquePatch = yield* runGit(
          repository,
          "diff",
          "--cached",
          "--binary",
          "--",
          "binary-type",
        );
        const opaque = (yield* runPatchManifest(opaquePatch, { cwd: dir })).files[0]!;
        assert.include(opaque.patch, "GIT binary patch");
        assert.notInclude(opaque.patch, "literal ");
        assert.strictEqual(opaque.patch.split("diff --git ").length - 1, 2);

        const binaryPatch = yield* runGit(
          repository,
          "diff",
          "--cached",
          "--binary",
          "--",
          "binary.dat",
        );
        const binary = yield* runPatchManifest(binaryPatch, { cwd: dir });
        assert.strictEqual(binary.files[0]!.path, "binary.dat");
        assert.notInclude(binary.files[0]!.patch, "literal ");
        assert.include(binary.files[0]!.patch, "GIT binary patch");

        const emptyPatch = yield* runGit(
          repository,
          "diff",
          "--cached",
          "--no-renames",
          "--",
          "added-empty",
          "deleted-empty",
        );
        const empty = yield* runPatchManifest(emptyPatch, { cwd: dir });
        assert.deepStrictEqual(
          empty.files.map((f) => f.path),
          ["added-empty", "deleted-empty"],
        );

        const pageDir = yield* makeDiffPage(dir, "native-patch");
        for (const value of [manifest, empty, binary]) {
          yield* cmdDataSet(pageDir, "native-patch", value);
          const stored = yield* readPageData(pageDir);
          assert.deepStrictEqual(stored.sources["native-patch"]!.value, value);
        }
      }).pipe(Effect.provide(makeLiveLayer(stateHome)));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live("runs git cleanly regardless of user diff/color settings, handles --no-index/empty/errors", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-config-" });
      const repository = pathService.join(dir, "configured");
      yield* fs.makeDirectory(pathService.join(repository, "src"), {
        recursive: true,
      });

      yield* runGit(repository, "init", "-q");
      yield* runGit(repository, "config", "user.email", "test@example.com");
      yield* runGit(repository, "config", "user.name", "Test");
      yield* fs.writeFileString(
        pathService.join(repository, "src", "app.py"),
        "one\ntwo\n",
      );
      yield* fs.writeFileString(
        pathService.join(repository, "old name.txt"),
        "kept\n",
      );
      yield* runGit(repository, "add", ".");
      yield* runGit(repository, "commit", "-qm", "base");
      yield* fs.writeFileString(
        pathService.join(repository, "src", "app.py"),
        "one\n2\n",
      );
      yield* runGit(repository, "mv", "old name.txt", "new name.txt");
      yield* fs.writeFileString(pathService.join(repository, "new.py"), "new\n");

      const run = (
        args: ReadonlyArray<string>,
        options?: { readonly setting?: string; readonly patch?: string },
      ) => {
        const settingEnv: Record<string, string | undefined> = {};
        if (options?.setting !== undefined) {
          const eq = options.setting.indexOf("=");
          settingEnv["GIT_CONFIG_COUNT"] = "1";
          settingEnv["GIT_CONFIG_KEY_0"] = options.setting.slice(0, eq);
          settingEnv["GIT_CONFIG_VALUE_0"] = options.setting.slice(eq + 1);
        }
        return runLeaf(["package", "run", "diff", "patch_manifest.ts", ...args], {
          cwd: repository,
          ...(options?.setting !== undefined ? { env: settingEnv } : {}),
          ...(options?.patch !== undefined ? { stdin: options.patch } : {}),
        });
      };

      const plain = yield* run(["HEAD"]);
      assert.strictEqual(plain.exitCode, 0, plain.stderr);
      const files = (JSON.parse(plain.stdout) as PatchManifest).files;
      assert.deepStrictEqual(
        files.map((f) => f.path),
        ["new name.txt", "src/app.py"],
      );
      assert.strictEqual(files[1]!.before, "one\ntwo\n");

      for (const setting of [
        "diff.mnemonicPrefix=true",
        "diff.noprefix=true",
        "diff.external=echo",
        "color.ui=always",
      ]) {
        const res = yield* run(["HEAD"], { setting });
        assert.strictEqual(res.exitCode, 0, `${setting}: ${res.stderr}`);
        assert.strictEqual(res.stdout, plain.stdout, setting);
      }

      const outsideRes = yield* run(["--no-index", "src/app.py", "new.py"]);
      assert.strictEqual(outsideRes.exitCode, 0, outsideRes.stderr);
      const outside = (JSON.parse(outsideRes.stdout) as PatchManifest).files;
      assert.include(outside[0]!.patch, "+new");

      const emptyRes = yield* run(["HEAD", "HEAD"]);
      assert.strictEqual(emptyRes.exitCode, 0, emptyRes.stderr);
      assert.deepStrictEqual(JSON.parse(emptyRes.stdout), { files: [] });

      for (const unreadable of [
        ["absent"],
        ["--no-index", "new.py", "absent"],
      ] as const) {
        const refused = yield* run(unreadable);
        assert.notStrictEqual(refused.exitCode, 0, unreadable.join(" "));
        assert.strictEqual(refused.stdout, "", unreadable.join(" "));
        assert.include(refused.stderr, "absent", unreadable.join(" "));
      }

      for (const piped of [
        "\x1b[1mdiff --git a/app.py b/app.py\x1b[m\n",
        "app.py --- Python\n",
        "",
      ]) {
        const unread = yield* run([], { patch: piped });
        assert.notStrictEqual(unread.exitCode, 0, JSON.stringify(piped));
        assert.strictEqual(unread.stdout, "", JSON.stringify(piped));
        assert.include(unread.stderr, "diff --git", JSON.stringify(piped));
      }
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  for (const gitMode of ["absent", "lost-an-object"] as const) {
    it.live(
      `piped patch succeeds without preimage git cannot give (${gitMode})`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: `leaf-pm-nogit-${gitMode}-`,
          });
          const binaries = pathService.join(dir, "bin");
          yield* fs.makeDirectory(binaries, { recursive: true });
          yield* fs.symlink(process.execPath, pathService.join(binaries, "bun"));

          if (gitMode === "lost-an-object") {
            const fakeGit = pathService.join(binaries, "git");
            yield* fs.writeFileString(
              fakeGit,
              "#!/bin/sh\n" +
                'case "$2" in\n' +
                "--batch-check) printf 'aaaaaaa blob 4\\nbbbbbbb blob 4\\n' ;;\n" +
                "--batch) printf 'aaaaaaa missing\\nbbbbbbb blob 4\\nold\\n\\n' ;;\n" +
                "esac\n",
            );
            yield* fs.chmod(fakeGit, 0o755);
          }

          const patch = [
            ["lost.txt", "aaaaaaa"],
            ["kept.txt", "bbbbbbb"],
          ]
            .map(
              ([name, oid]) =>
                `diff --git a/${name} b/${name}\nindex ${oid}..ccccccc 100644\n` +
                `--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+new\n`,
            )
            .join("");

          const ran = yield* runLeaf(["package", "run", "diff", "patch_manifest.ts"], {
            cwd: dir,
            env: { HOME: dir, PATH: binaries },
            extendEnv: false,
            stdin: patch,
          });
          assert.strictEqual(ran.exitCode, 0, ran.stderr);
          const parsed = JSON.parse(ran.stdout) as PatchManifest;
          assert.deepStrictEqual(
            parsed.files.map((f) => f.before ?? null),
            [null, gitMode === "absent" ? null : "old\n"],
          );
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  it.live("attaches `before` only for small UTF-8 textual changes inside the repo", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pm-before-" });
      const stateHome = pathService.join(dir, "state");
      const repository = pathService.join(dir, "repo");
      yield* fs.makeDirectory(stateHome, { recursive: true });
      yield* fs.makeDirectory(repository, { recursive: true });

      yield* Effect.gen(function* () {
        yield* runGit(repository, "init", "-q");
        yield* runGit(repository, "config", "user.email", "test@example.com");
        yield* runGit(repository, "config", "user.name", "Test");

        const modBefore = Array.from({ length: 19 }, (_, i) => `line ${i + 1}\n`).join(
          "",
        );
        const renBefore = "rename alpha\nrename beta\nrename gamma\n";
        const copyBefore = "copy one\ncopy two\ncopy three\ncopy four\n";
        const largeBefore = `${"x".repeat(256 * 1024 + 16)}\n`;
        const latinPrefix = Uint8Array.from([
          0x6c, 0x61, 0x74, 0x69, 0x6e, 0x2d, 0xe9, 0x0a,
        ]);
        const latinRest = encoder.encode(
          Array.from({ length: 10 }, (_, i) => `row ${i + 2}\n`).join(""),
        );
        const latinBefore = new Uint8Array([...latinPrefix, ...latinRest]);

        yield* fs.writeFileString(pathService.join(repository, "mod.py"), modBefore);
        yield* fs.writeFileString(pathService.join(repository, "old.py"), renBefore);
        yield* fs.writeFileString(pathService.join(repository, "src.txt"), copyBefore);
        yield* fs.writeFileString(pathService.join(repository, "deleted.py"), "gone\n");
        yield* fs.writeFileString(
          pathService.join(repository, "mode.sh"),
          "#!/bin/sh\necho hi\n",
        );
        yield* fs.writeFile(
          pathService.join(repository, "binary.dat"),
          encoder.encode("old\0blob\n"),
        );
        yield* fs.writeFile(pathService.join(repository, "latin.txt"), latinBefore);
        yield* fs.writeFileString(
          pathService.join(repository, "large.txt"),
          largeBefore,
        );
        yield* fs.writeFileString(pathService.join(repository, "replace"), "file\n");

        yield* runGit(repository, "add", ".");
        yield* runGit(repository, "commit", "-qm", "base");

        yield* fs.writeFileString(
          pathService.join(repository, "mod.py"),
          modBefore.replace("line 10", "line ten"),
        );
        yield* fs.remove(pathService.join(repository, "old.py"));
        yield* fs.writeFileString(
          pathService.join(repository, "new.py"),
          renBefore.replace("beta", "BETA"),
        );
        yield* fs.writeFileString(
          pathService.join(repository, "copied.txt"),
          `${copyBefore}copy five\n`,
        );
        yield* fs.writeFileString(
          pathService.join(repository, "added.py"),
          "brand new\n",
        );
        yield* fs.remove(pathService.join(repository, "deleted.py"));
        yield* fs.chmod(pathService.join(repository, "mode.sh"), 0o755);
        yield* fs.writeFile(
          pathService.join(repository, "binary.dat"),
          encoder.encode("new\0blob\n"),
        );
        const latinAfterRest = encoder.encode(
          Array.from({ length: 10 }, (_, i) => `row ${i + 2}\n`)
            .join("")
            .replace("row 10", "row ten"),
        );
        yield* fs.writeFile(
          pathService.join(repository, "latin.txt"),
          new Uint8Array([...latinPrefix, ...latinAfterRest]),
        );
        yield* fs.writeFileString(
          pathService.join(repository, "large.txt"),
          `${largeBefore}tail\n`,
        );
        yield* fs.remove(pathService.join(repository, "replace"));
        yield* fs.symlink("mod.py", pathService.join(repository, "replace"));

        yield* runGit(repository, "add", ".");
        const patch = yield* runGit(
          repository,
          "diff",
          "--cached",
          "-U3",
          "-M",
          "-C",
          "--find-copies-harder",
        );

        const inRepo = yield* runPatchManifest(patch, { cwd: repository });
        const byPath = new Map(inRepo.files.map((e) => [e.path, e]));
        assert.strictEqual(byPath.get("mod.py")!.before, modBefore);
        assert.strictEqual(byPath.get("new.py")!.before, renBefore);
        assert.strictEqual(byPath.get("copied.txt")!.before, copyBefore);
        for (const omitted of [
          "added.py",
          "deleted.py",
          "mode.sh",
          "binary.dat",
          "latin.txt",
          "large.txt",
          "replace",
        ]) {
          assert.isFalse("before" in byPath.get(omitted)!, omitted);
        }

        const outside = yield* runPatchManifest(patch, { cwd: dir });
        for (const entry of outside.files) {
          assert.isFalse("before" in entry, entry.path);
        }

        const pageDir = yield* makeDiffPage(dir, "hydrated-patch");
        yield* cmdDataSet(pageDir, "hydrated-patch", inRepo);
        const stored = yield* readPageData(pageDir);
        assert.deepStrictEqual(stored.sources["hydrated-patch"]!.value, inRepo);
      }).pipe(Effect.provide(makeLiveLayer(stateHome)));
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
