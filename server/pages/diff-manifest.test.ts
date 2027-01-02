import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import diffPatchCases from "../../tests/diff_patch_cases.json";
import { runMainCliWithStdin, runProcess } from "../commands/cli-test-helpers";
import { activateSource } from "../records/activation";
import { makeTestAgentsLayer, makeTestPage } from "../records/contract-test-helpers";
import { cmdDataSet } from "../records/page-data";
import { readData } from "../source/data";
import { readPageCandidate } from "../source/layer";
import { canonicalPath, pluginRoot } from "../storage/files";

const utf8 = new TextEncoder();

interface ManifestEntry {
  readonly path: string;
  readonly patch: string;
  readonly before?: string;
}
interface PatchManifest {
  readonly files: ReadonlyArray<ManifestEntry>;
}

const runScript = (
  args: ReadonlyArray<string>,
  options?: Parameters<typeof runProcess>[2],
) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const script = pathService.join(
      yield* pluginRoot(),
      "packages",
      "diff",
      "scripts",
      "patch_manifest.ts",
    );
    return yield* runProcess(
      process.execPath,
      ["--no-install", script, ...args],
      options,
    );
  });

const parseManifest = (patch: string, cwd?: string) =>
  runScript([], { stdin: patch, ...(cwd !== undefined ? { cwd } : {}) }).pipe(
    Effect.map(({ exitCode, stdout, stderr }) => {
      assert.strictEqual(exitCode, 0, stderr || stdout);
      return JSON.parse(stdout) as PatchManifest;
    }),
  );

const git = (repo: string, ...args: ReadonlyArray<string>) =>
  runProcess("git", ["-C", repo, ...args]).pipe(
    Effect.map(({ exitCode, stdout, stderr }) => {
      assert.strictEqual(exitCode, 0, `git ${args.join(" ")}: ${stderr}`);
      return stdout;
    }),
  );

const makeDiffPage = (sourceName: string) =>
  makeTestPage({
    prefix: "leaf-diff-manifest-",
    packages: ["default", "diff"],
    html:
      `<!doctype html><html><head><title>Diff</title></head><body><main>` +
      `<lf-diff id="d1" source="${sourceName}"></lf-diff></main></body></html>`,
  });

describe("packages/diff/scripts/patch_manifest.ts", () => {
  it.live(
    "shows what changed since a snapshot, from a clean tree, a changed one and one with new files, and leaves the index alone",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const repo = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-diff-since-" });
        const write = (name: string, text: string) =>
          fs.writeFileString(`${repo}/${name}`, text);
        const script = (...args: ReadonlyArray<string>) =>
          runScript(args, { cwd: `${repo}/src` }).pipe(
            Effect.map(({ exitCode, stdout, stderr }) => {
              assert.strictEqual(exitCode, 0, stderr);
              return stdout.trim();
            }),
          );
        const since = (id: string) =>
          script("--since", id).pipe(
            Effect.map((out) =>
              (JSON.parse(out) as PatchManifest).files.map((file) => [
                file.path,
                file.patch.split("\n").filter((line) => /^[-+](?![-+])/.test(line)),
              ]),
            ),
          );

        yield* git(repo, "init", "-q");
        yield* git(repo, "config", "user.email", "test@example.com");
        yield* git(repo, "config", "user.name", "Test");
        yield* fs.makeDirectory(`${repo}/src`);
        yield* write(".gitignore", "*.log\n");
        yield* write("src/app.py", "one\n");
        yield* git(repo, "add", ".");
        yield* git(repo, "commit", "-qm", "base");

        const clean = yield* script("--snapshot");
        assert.deepStrictEqual(yield* since(clean), []);
        yield* write("src/app.py", "two\n");
        yield* write("added.py", "new\n");
        yield* write("run.log", "ignored\n");
        const first = [
          ["added.py", ["+new"]],
          ["src/app.py", ["-one", "+two"]],
        ];
        assert.deepStrictEqual(yield* since(clean), first);

        const changed = yield* script("--snapshot");
        yield* write("added.py", "newer\n");
        yield* git(repo, "add", "src/app.py");
        const status = yield* git(repo, "status", "--porcelain");
        assert.deepStrictEqual(yield* since(changed), [
          ["added.py", ["-new", "+newer"]],
        ]);
        assert.strictEqual(yield* git(repo, "status", "--porcelain"), status);

        const empty = yield* runScript(["--since", ""], { cwd: repo });
        assert.strictEqual(empty.exitCode, 1);
        assert.include(empty.stderr, "--since needs the id");
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "parses multi-file patches (renames, C-quoted UTF-8, spaces) and stores via data set",
    () =>
      Effect.gen(function* () {
        const { root, pageDir, stateHome } = yield* makeDiffPage("review-patch");
        const patch = [
          "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,2 +1,2 @@\n def run():\n-    return 1\n+    return 2",
          "diff --git a/short.txt b/much-longer-name.txt\n--- a/short.txt\n+++ b/much-longer-name.txt\n@@ -1 +1 @@\n-old\n+new",
          'diff --git "a/short\\t.txt" b/quoted-src-unequal.txt\n--- "a/short\\t.txt"\n+++ b/quoted-src-unequal.txt\n@@ -1 +1 @@\n-old\n+new',
          'diff --git a/short.txt "b/quoted\\tdst-unequal.txt"\n--- a/short.txt\n+++ "b/quoted\\tdst-unequal.txt"\n@@ -1 +1 @@\n-old\n+new',
          "diff --git a/my b/a.txt b/other b/name.txt\n--- a/my b/a.txt\t\n+++ b/other b/name.txt\t\n@@ -1 +1 @@\n-old\n+new",
          "diff --git a/old.py b/new.py\nsimilarity index 78%\nrename from old.py\nrename to new.py\n--- a/old.py\n+++ b/new.py\n@@ -1 +1 @@\n-OLD = True\n+NEW = True",
          "diff --git a/docs/old.md b/docs/new.md\nsimilarity index 100%\nrename from docs/old.md\nrename to docs/new.md",
          'diff --git "a/caf\\303\\2512026 notes.py" "b/caf\\303\\2512026 notes.py"\n--- "a/caf\\303\\2512026 notes.py"\n+++ "b/caf\\303\\2512026 notes.py"\n@@ -1 +1 @@\n-OLD = True\n+NEW = True',
          "diff --git a/src/second file.py b/src/second file.py\n--- a/src/second file.py\t\n+++ b/src/second file.py\t\n@@ -1 +1 @@\n-OLD = True\n+NEW = True\n",
        ].join("\n");

        const manifest = yield* parseManifest(patch, root);
        yield* Effect.gen(function* () {
          assert.isNull((yield* activateSource(pageDir)).error);
          yield* cmdDataSet(pageDir, "review-patch", manifest);
          const reg = (yield* readPageCandidate(pageDir))!.registry;
          const stored = (yield* readData(pageDir, reg)).sources["review-patch"]!
            .value as PatchManifest;
          assert.deepStrictEqual(
            stored.files.map((f) => f.path),
            [
              "app.py",
              "much-longer-name.txt",
              "quoted-src-unequal.txt",
              "quoted\tdst-unequal.txt",
              "other b/name.txt",
              "new.py",
              "docs/new.md",
              "café2026 notes.py",
              "src/second file.py",
            ],
          );
          for (const f of stored.files) {
            assert.deepStrictEqual(Object.keys(f).sort(), ["patch", "path"]);
            assert.isTrue(f.patch.startsWith("diff --git "));
          }
        }).pipe(Effect.provide(makeTestAgentsLayer(stateHome)));
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "matches every files case in tests/diff_patch_cases.json, preserves line separators, and keeps raw evidence intact",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-diff-cases-" });

        for (const c of diffPatchCases.cases) {
          if ("files" in c && Array.isArray(c.files)) {
            const manifest = yield* parseManifest(c.patch, cwd);
            assert.deepStrictEqual(
              manifest.files.map((f) => f.path),
              c.files,
              c.id,
            );
          }
        }

        const sepPatch =
          "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ a/a.txt\n@@ -1 +1 @@\n" +
          "-a\rdiff --git a/no b/no\r+++ b/no\u2028rename to no\u2029GIT binary patch\u2028\n+b\n";
        assert.deepStrictEqual(yield* parseManifest(sepPatch, cwd), {
          files: [{ path: "a.txt", patch: sepPatch }],
        });

        for (const patchText of [
          "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-old\n+GIT binary patch\n",
          "diff --git a/old.py b/new.py\nsimilarity index 100%\nrename from old.py\nrename to new.py\n--- a/old.py\n+++ b/new.py\n-before\n+after\n",
          "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before\n+after\n+lost\n",
          "diff --git a/app.py b/app.py\n@@ -1 +1 @@\n--- bogus-old\n+++ bogus-new\n",
          "diff --git a/app.py b/app.py\n--- a/other.py\n+++ a/other.py\n@@ -1 +1 @@\n-before\n+after\n",
          "diff --git a/new.py b/new.py\nnew file mode 100644\n--- /dev/null\n+++ b/new.py\n@@ -0,0 +3 @@\n+partial\n",
          "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before\n+after\ndiff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before\n+after\n",
        ]) {
          assert.strictEqual(
            (yield* parseManifest(patchText, cwd)).files.map((f) => f.patch).join(""),
            patchText,
          );
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "preserves native git file operations (copies, modes, symlinks, binaries, empty files) without invented hunks",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { root, pageDir, stateHome } = yield* makeDiffPage("native-patch");
        const repo = pathService.join(root, "native");
        const at = (name: string) => pathService.join(repo, name);
        yield* fs.makeDirectory(repo, { recursive: true });
        yield* git(repo, "init", "-q");

        const copySource = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join("");
        const original: Readonly<Record<string, Uint8Array>> = {
          "mode.sh": utf8.encode("echo ready\n"),
          "binary.dat": utf8.encode("old\0blob\n"),
          "deleted-empty": new Uint8Array(0),
          "copy-source.txt": utf8.encode(copySource),
          "old name.txt": utf8.encode("same text\n"),
          "old-mode.txt": utf8.encode("same mode\n"),
          "changed-type": utf8.encode("before\n"),
          "same-type-content": utf8.encode("target"),
          "binary-type": utf8.encode("old\0binary\n"),
        };
        for (const [name, content] of Object.entries(original)) {
          yield* fs.writeFile(at(name), content);
        }
        yield* fs.symlink("old-target", at("removed-link"));
        yield* git(repo, "add", ".");
        yield* git(
          repo,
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
          yield* fs.remove(at(name));
          yield* fs.symlink(target, at(name));
        }
        yield* fs.remove(at("removed-link"));
        yield* fs.writeFileString(at("removed-link"), "after\n");
        yield* fs.chmod(at("mode.sh"), 0o755);
        yield* fs.writeFile(at("binary.dat"), utf8.encode("new\0blob\n"));
        yield* fs.remove(at("deleted-empty"));
        yield* fs.writeFileString(at("added-empty"), "");
        yield* fs.writeFile(at("copy-pure.txt"), original["copy-source.txt"]!);
        yield* fs.writeFileString(at("copy-edited.txt"), `${copySource}extra line\n`);
        yield* fs.rename(at("old name.txt"), at("new name.txt"));
        yield* fs.rename(at("old-mode.txt"), at("new-mode.txt"));
        yield* fs.chmod(at("new-mode.txt"), 0o755);
        yield* git(repo, "add", ".");

        const patch = yield* git(
          repo,
          "diff",
          "--cached",
          "-M",
          "-C",
          "--find-copies-harder",
        );
        const manifest = yield* parseManifest(patch, root);
        const files = Object.fromEntries(manifest.files.map((f) => [f.path, f]));
        assert.deepStrictEqual(Object.keys(files).sort(), [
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
        ]);
        for (const f of Object.values(files)) {
          assert.deepStrictEqual(Object.keys(f).sort(), ["patch", "path"]);
        }
        assert.strictEqual(manifest.files.map((f) => f.patch).join(""), patch);
        for (const p of [
          "changed-type",
          "same-type-content",
          "binary-type",
          "removed-link",
        ]) {
          assert.strictEqual(files[p]!.patch.split("diff --git ").length - 1, 2, p);
        }

        const opaque = (yield* parseManifest(
          yield* git(repo, "diff", "--cached", "--binary", "--", "binary-type"),
          root,
        )).files[0]!;
        assert.include(opaque.patch, "GIT binary patch");
        assert.notInclude(opaque.patch, "literal ");
        assert.strictEqual(opaque.patch.split("diff --git ").length - 1, 2);

        const binary = yield* parseManifest(
          yield* git(repo, "diff", "--cached", "--binary", "--", "binary.dat"),
          root,
        );
        assert.strictEqual(binary.files[0]!.path, "binary.dat");
        assert.include(binary.files[0]!.patch, "GIT binary patch");
        assert.notInclude(binary.files[0]!.patch, "literal ");

        const empty = yield* parseManifest(
          yield* git(
            repo,
            "diff",
            "--cached",
            "--no-renames",
            "--",
            "added-empty",
            "deleted-empty",
          ),
          root,
        );
        assert.deepStrictEqual(
          empty.files.map((f) => f.path),
          ["added-empty", "deleted-empty"],
        );

        yield* Effect.gen(function* () {
          assert.isNull((yield* activateSource(pageDir)).error);
          const reg = (yield* readPageCandidate(pageDir))!.registry;
          for (const value of [manifest, empty, binary]) {
            yield* cmdDataSet(pageDir, "native-patch", value);
            assert.deepStrictEqual(
              (yield* readData(pageDir, reg)).sources["native-patch"]!.value,
              value,
            );
          }
        }).pipe(Effect.provide(makeTestAgentsLayer(stateHome)));
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "runs git cleanly under custom git config settings, handles --no-index/empty/errors, and handles absent/missing git preimages",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* canonicalPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "leaf-diff-gitcfg-" }),
        );
        const repo = pathService.join(root, "configured");
        yield* fs.makeDirectory(pathService.join(repo, "src"), { recursive: true });
        yield* git(repo, "init", "-q");
        yield* git(repo, "config", "user.email", "test@example.com");
        yield* git(repo, "config", "user.name", "Test");
        yield* fs.writeFileString(
          pathService.join(repo, "src", "app.py"),
          "one\ntwo\n",
        );
        yield* fs.writeFileString(pathService.join(repo, "old name.txt"), "kept\n");
        yield* git(repo, "add", ".");
        yield* git(repo, "commit", "-qm", "base");
        yield* fs.writeFileString(pathService.join(repo, "src", "app.py"), "one\n2\n");
        yield* git(repo, "mv", "old name.txt", "new name.txt");
        yield* fs.writeFileString(pathService.join(repo, "new.py"), "new\n");

        const runViaPackage = (
          args: ReadonlyArray<string>,
          options?: { readonly setting?: string; readonly patch?: string },
        ) => {
          const env: Record<string, string | undefined> = {};
          if (options?.setting !== undefined) {
            const eq = options.setting.indexOf("=");
            env["GIT_CONFIG_COUNT"] = "1";
            env["GIT_CONFIG_KEY_0"] = options.setting.slice(0, eq);
            env["GIT_CONFIG_VALUE_0"] = options.setting.slice(eq + 1);
          }
          return runScript(args, {
            cwd: repo,
            env,
            ...(options?.patch !== undefined ? { stdin: options.patch } : {}),
          });
        };

        const cliPlain = yield* runMainCliWithStdin(
          ["package", "run", "diff", "patch_manifest.ts"],
          "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-1\n+2\n",
        );
        assert.strictEqual(cliPlain.exitCode, 0, cliPlain.stderr || cliPlain.stdout);
        assert.deepStrictEqual(
          (JSON.parse(cliPlain.stdout) as PatchManifest).files.map((f) => f.path),
          ["a.txt"],
        );

        const plain = yield* runViaPackage(["HEAD"]);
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
          assert.strictEqual(
            (yield* runViaPackage(["HEAD"], { setting })).stdout,
            plain.stdout,
            setting,
          );
        }

        const outside = (
          JSON.parse(
            (yield* runViaPackage(["--no-index", "src/app.py", "new.py"])).stdout,
          ) as PatchManifest
        ).files;
        assert.strictEqual(outside[0]!.path, "new.py");
        assert.include(outside[0]!.patch, "+new");
        assert.deepStrictEqual(
          JSON.parse((yield* runViaPackage(["HEAD", "HEAD"])).stdout),
          { files: [] },
        );

        for (const unreadable of [["absent"], ["--no-index", "new.py", "absent"]]) {
          const refused = yield* runViaPackage(unreadable);
          assert.notStrictEqual(refused.exitCode, 0, unreadable.join(" "));
          assert.strictEqual(refused.stdout, "", unreadable.join(" "));
          assert.include(refused.stderr, "absent", unreadable.join(" "));
        }

        for (const piped of [
          "\x1b[1mdiff --git a/app.py b/app.py\x1b[m\n",
          "app.py --- Python\n",
          "",
        ]) {
          const unread = yield* runViaPackage([], { patch: piped });
          assert.notStrictEqual(unread.exitCode, 0, JSON.stringify(piped));
          assert.strictEqual(unread.stdout, "", JSON.stringify(piped));
          assert.include(unread.stderr, "diff --git", JSON.stringify(piped));
        }

        const patch = [
          ["lost.txt", "aaaaaaa"],
          ["kept.txt", "bbbbbbb"],
        ]
          .map(
            ([name, oid]) =>
              `diff --git a/${name} b/${name}\nindex ${oid}..ccccccc 100644\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+new\n`,
          )
          .join("");
        for (const mode of ["absent", "lost-an-object"] as const) {
          const bins = pathService.join(root, `bin-${mode}`);
          yield* fs.makeDirectory(bins, { recursive: true });
          if (mode === "lost-an-object") {
            const fakeGit = pathService.join(bins, "git");
            yield* fs.writeFileString(
              fakeGit,
              '#!/bin/sh\ncase "$2" in\n' +
                "--batch-check) printf 'aaaaaaa blob 4\\nbbbbbbb blob 4\\n' ;;\n" +
                "--batch) printf 'aaaaaaa missing\\nbbbbbbb blob 4\\nold\\n\\n' ;;\nesac\n",
            );
            yield* fs.chmod(fakeGit, 0o755);
          }
          const ran = yield* runScript([], {
            cwd: root,
            env: { HOME: root, PATH: bins },
            extendEnv: false,
            stdin: patch,
          });
          assert.strictEqual(ran.exitCode, 0, ran.stderr);
          assert.deepStrictEqual(
            (JSON.parse(ran.stdout) as PatchManifest).files.map(
              (f) => f.before ?? null,
            ),
            [null, mode === "absent" ? null : "old\n"],
          );
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "attaches before only for small UTF-8 textual changes inside the producing repository",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const { root, pageDir, stateHome } = yield* makeDiffPage("hydrated-patch");
        const repo = pathService.join(root, "repo");
        const at = (name: string) => pathService.join(repo, name);
        yield* fs.makeDirectory(repo, { recursive: true });
        yield* git(repo, "init", "-q");
        yield* git(repo, "config", "user.email", "test@example.com");
        yield* git(repo, "config", "user.name", "Test");

        const modBefore = Array.from({ length: 19 }, (_, i) => `line ${i + 1}\n`).join(
          "",
        );
        const renBefore = "rename alpha\nrename beta\nrename gamma\n";
        const copyBefore = "copy one\ncopy two\ncopy three\ncopy four\n";
        const largeBefore = `${"x".repeat(256 * 1024 + 16)}\n`;
        const latinTail = Array.from({ length: 10 }, (_, i) => `row ${i + 2}\n`).join(
          "",
        );
        const latin = (t: string) =>
          Uint8Array.from([...utf8.encode("latin-"), 0xe9, 0x0a, ...utf8.encode(t)]);

        for (const [name, data] of Object.entries({
          "mod.py": modBefore,
          "old.py": renBefore,
          "src.txt": copyBefore,
          "deleted.py": "gone\n",
          "mode.sh": "#!/bin/sh\necho hi\n",
          "binary.dat": utf8.encode("old\0blob\n"),
          "latin.txt": latin(latinTail),
          "large.txt": largeBefore,
          replace: "file\n",
        })) {
          if (typeof data === "string") yield* fs.writeFileString(at(name), data);
          else yield* fs.writeFile(at(name), data);
        }
        yield* git(repo, "add", ".");
        yield* git(repo, "commit", "-qm", "base");

        yield* fs.writeFileString(
          at("mod.py"),
          modBefore.replace("line 10", "line ten"),
        );
        yield* fs.remove(at("old.py"));
        yield* fs.writeFileString(at("new.py"), renBefore.replace("beta", "BETA"));
        yield* fs.writeFileString(at("copied.txt"), `${copyBefore}copy five\n`);
        yield* fs.writeFileString(at("added.py"), "brand new\n");
        yield* fs.remove(at("deleted.py"));
        yield* fs.chmod(at("mode.sh"), 0o755);
        yield* fs.writeFile(at("binary.dat"), utf8.encode("new\0blob\n"));
        yield* fs.writeFile(
          at("latin.txt"),
          latin(latinTail.replace("row 10", "row ten")),
        );
        yield* fs.writeFileString(at("large.txt"), `${largeBefore}tail\n`);
        yield* fs.remove(at("replace"));
        yield* fs.symlink("mod.py", at("replace"));
        yield* git(repo, "add", ".");

        const patch = yield* git(
          repo,
          "diff",
          "--cached",
          "-U3",
          "-M",
          "-C",
          "--find-copies-harder",
        );
        const inRepo = yield* parseManifest(patch, repo);
        const byPath = Object.fromEntries(inRepo.files.map((f) => [f.path, f]));
        assert.strictEqual(byPath["mod.py"]?.before, modBefore);
        assert.strictEqual(byPath["new.py"]?.before, renBefore);
        assert.strictEqual(byPath["copied.txt"]?.before, copyBefore);
        for (const omitted of [
          "added.py",
          "deleted.py",
          "mode.sh",
          "binary.dat",
          "latin.txt",
          "large.txt",
          "replace",
        ]) {
          assert.isUndefined(byPath[omitted]?.before, omitted);
        }
        for (const entry of (yield* parseManifest(patch, root)).files) {
          assert.isUndefined(entry.before, entry.path);
        }

        yield* Effect.gen(function* () {
          assert.isNull((yield* activateSource(pageDir)).error);
          yield* cmdDataSet(pageDir, "hydrated-patch", inRepo);
          const reg = (yield* readPageCandidate(pageDir))!.registry;
          assert.deepStrictEqual(
            (yield* readData(pageDir, reg)).sources["hydrated-patch"]!.value,
            inRepo,
          );
        }).pipe(Effect.provide(makeTestAgentsLayer(stateHome)));
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
