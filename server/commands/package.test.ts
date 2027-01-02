import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import {
  cmdPackageCheck,
  starterElementDeclaration,
  starterWidgetModule,
  starterWidgetStyles,
} from "../pages/packages";
import { homeDir } from "../platform/fs-ops";
import { launcher, pluginRoot } from "../storage/files";
import { getMainTs, runMainCli, runMainProcess, runProcess } from "./cli-test-helpers";

const runBunWithStdin = (
  args: ReadonlyArray<string>,
  options?: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly stdin?: string;
  },
) =>
  Effect.gen(function* () {
    const mainTs = yield* getMainTs;
    return yield* runProcess(
      process.execPath,
      ["--no-install", mainTs, ...args],
      options,
    );
  });

describe("commands/package (CLI end-to-end, resultCommand help, passthrough, static check)", () => {
  it.live(
    "runs `package list`, `init`, `install`, and `run` end to end",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-cli-" });
        const stateHome = pathService.join(tmp, "state");
        const env = { XDG_STATE_HOME: stateHome, LEAF_STDERR_APART: "0" };

        // 1. `package list` lists bundled packages including `default` (`always: true`).
        const list0 = yield* runMainCli(["package", "list"], { env });
        assert.strictEqual(list0.exitCode, 0, list0.stderr);
        const listed0 = JSON.parse(list0.stdout.trim()) as {
          packages: ReadonlyArray<{
            name: string;
            installed: boolean;
            always: boolean;
            description: string;
            entries: ReadonlyArray<string>;
            contracts: ReadonlyArray<string>;
          }>;
        };
        const byName0 = new Map(listed0.packages.map((p) => [p.name, p]));
        assert.isTrue(byName0.has("reading"));
        assert.strictEqual(byName0.get("default")?.always, true);
        assert.strictEqual(byName0.get("default")?.installed, false);
        assert.include(byName0.get("default")!.entries, "lf-options");
        assert.include(byName0.get("default")!.contracts, "text-document");
        assert.deepStrictEqual(
          listed0.packages
            .filter((p) => p.name !== "default" && p.always)
            .map((p) => p.name),
          [],
        );
        assert.deepStrictEqual(
          listed0.packages
            .filter((p) => !p.always && p.description.length === 0)
            .map((p) => p.name),
          [],
        );
        assert.isTrue(byName0.has("inbox"));

        // 2. `package init` creates starter files and deduplicates `--widget`.
        const kit = pathService.join(tmp, "team-kit");
        const initRes = yield* runMainCli(
          [
            "package",
            "init",
            kit,
            "--widget",
            "lf-alpha",
            "--widget",
            "lf-beta",
            "--widget",
            "lf-alpha",
          ],
          { env },
        );
        assert.strictEqual(initRes.exitCode, 0, initRes.stderr);
        const initJson = JSON.parse(initRes.stdout.trim()) as {
          package: string;
          widgets: ReadonlyArray<string>;
        };
        assert.deepStrictEqual(initJson.widgets, ["lf-alpha", "lf-beta"]);
        assert.deepStrictEqual(
          JSON.parse(yield* fs.readFileString(pathService.join(kit, "registry.json"))),
          {
            "lf-alpha": starterElementDeclaration("lf-alpha"),
            "lf-beta": starterElementDeclaration("lf-beta"),
          },
        );
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(kit, "widgets", "lf-alpha.ts")),
          starterWidgetModule("lf-alpha"),
        );
        assert.include(
          yield* fs.readFileString(pathService.join(kit, "registry.d.ts")),
          "export type LfAlpha =",
        );
        const typesRun = yield* runMainCli(["package", "types", kit], { env });
        assert.strictEqual(typesRun.exitCode, 0, typesRun.stderr);
        assert.strictEqual(JSON.parse(typesRun.stdout.trim()).changed, false);
        assert.strictEqual(
          yield* fs.readFileString(pathService.join(kit, "defaults.css")),
          `${starterWidgetStyles("lf-alpha").trimEnd()}\n\n${starterWidgetStyles("lf-beta")}`,
        );

        // 3. `package install` publishes an immutable snapshot and surfaces in `package list`.
        yield* fs.makeDirectory(pathService.join(kit, "instructions"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(kit, "instructions", "author.md"),
          "# Team Kit\n\nUse this kit for team cards.\n\nSecond paragraph.\n",
        );
        yield* fs.makeDirectory(pathService.join(kit, "scripts"), { recursive: true });
        yield* fs.writeFileString(
          pathService.join(kit, "scripts", "echo.py"),
          [
            "# /// script",
            '# requires-python = ">=3.11"',
            "# ///",
            "import json, os, sys",
            'print(json.dumps({"argv": sys.argv[1:], "stdin": sys.stdin.read(), "leaf_bin": os.environ.get("LEAF_BIN")}))',
          ].join("\n") + "\n",
        );
        yield* fs.makeDirectory(pathService.join(kit, "scripts", "lib"));
        yield* fs.writeFileString(
          pathService.join(kit, "scripts", "lib", "status.ts"),
          "export const status: number = 7;\n",
        );
        yield* fs.writeFileString(
          pathService.join(kit, "scripts", "echo.ts"),
          [
            'import "node:os";',
            'import { status } from "./lib/status.ts";',
            "const argv: readonly string[] = process.argv.slice(2);",
            "const { LEAF_BIN: leaf_bin, LEAF_TEST_DOTENV: dotenv = null } = process.env;",
            "console.log(JSON.stringify({ argv, stdin: await Bun.stdin.text(), leaf_bin, dotenv }));",
            "process.exitCode = status;",
          ].join("\n") + "\n",
        );
        const installRes = yield* runMainCli(["package", "install", kit], { env });
        assert.strictEqual(installRes.exitCode, 0, installRes.stderr);
        const installedDir = (
          JSON.parse(installRes.stdout.trim()) as { package: string }
        ).package;
        assert.isTrue(
          yield* fs.exists(pathService.join(installedDir, "registry.json")),
        );

        const list1 = yield* runMainCli(["package", "list"], { env });
        const listed1 = JSON.parse(list1.stdout.trim()) as {
          packages: ReadonlyArray<{
            name: string;
            installed: boolean;
            always: boolean;
            description: string;
            entries: ReadonlyArray<string>;
            contracts: ReadonlyArray<string>;
          }>;
        };
        const installedEntry = listed1.packages.find((p) => p.name === "team-kit");
        assert.deepStrictEqual(installedEntry, {
          name: "team-kit",
          installed: true,
          always: false,
          description: "Use this kit for team cards.",
          entries: ["lf-alpha", "lf-beta"],
          contracts: [],
        });

        // 4. `package run` passes options and stdin verbatim and exports `LEAF_BIN`.
        const runRes = yield* runBunWithStdin(
          [
            "package",
            "run",
            "team-kit",
            "echo.py",
            "--help",
            "-n",
            "5",
            "--",
            "--flag",
          ],
          { env, stdin: "piped-body" },
        );
        assert.strictEqual(runRes.exitCode, 0, runRes.stderr);
        const echoed = JSON.parse(runRes.stdout.trim()) as {
          argv: ReadonlyArray<string>;
          stdin: string;
          leaf_bin: string;
        };
        assert.deepStrictEqual(echoed.argv, ["--help", "-n", "5", "--", "--flag"]);
        assert.strictEqual(echoed.stdin, "piped-body");
        assert.strictEqual(echoed.leaf_bin, yield* launcher());

        // 5. `package run` routes refusals (missing script & unknown package) to stderr (`printsItself`).
        const missingScript = yield* runMainProcess(
          ["package", "run", "team-kit", "nope.py"],
          { env },
        );
        assert.strictEqual(missingScript.exitCode, 1);
        assert.strictEqual(missingScript.stdout, "");
        assert.include(
          JSON.parse(missingScript.stderr.trim()).error,
          "no script 'nope.py'",
        );

        const unknownPkg = yield* runMainProcess(
          ["package", "run", "team-kits", "echo.py"],
          {
            env,
          },
        );
        assert.strictEqual(unknownPkg.exitCode, 1);
        assert.strictEqual(unknownPkg.stdout, "");
        assert.include(
          JSON.parse(unknownPkg.stderr.trim()).error,
          "unknown package 'team-kits'",
        );

        // 6. `package run` propagates non-zero script exit codes cleanly.
        yield* fs.writeFileString(
          pathService.join(kit, "scripts", "fail.py"),
          '# /// script\n# requires-python = ">=3.11"\n# ///\nimport sys\nprint("out-before-exit")\nsys.exit(7)\n',
        );
        const reinstall = yield* runMainCli(["package", "install", kit], { env });
        assert.strictEqual(reinstall.exitCode, 0, reinstall.stdout + reinstall.stderr);
        const failRun = yield* runMainProcess(
          ["package", "run", "team-kit", "fail.py"],
          {
            env,
          },
        );
        assert.strictEqual(failRun.exitCode, 7);
        assert.strictEqual(failRun.stdout.trim(), "out-before-exit");

        // 6b. Installed snapshot runs standalone after source deletion, and `bin/leaf` finds
        //     uv in ~/.local/bin and bun in ~/.bun/bin when PATH omits both.
        yield* fs.remove(kit, { recursive: true });
        const uvBin =
          Bun.which("uv") ??
          Bun.which("uv", { PATH: pathService.join(homeDir(), ".local", "bin") });
        assert.isNotNull(uvBin);
        const uvCache = (yield* runProcess(uvBin!, ["cache", "dir"])).stdout.trim();
        const fakeHome = pathService.join(tmp, "tool-home");
        for (const [rel, target] of [
          [".local/bin/uv", uvBin!],
          [".bun/bin/bun", process.execPath],
        ] as const) {
          const link = pathService.join(fakeHome, rel);
          yield* fs.makeDirectory(pathService.dirname(link), { recursive: true });
          yield* fs.symlink(target, link);
        }
        const outsidePathRun = yield* runProcess(
          yield* launcher(),
          ["package", "run", "team-kit", "echo.py", "--label", "x y"],
          {
            env: {
              ...env,
              UV: undefined,
              HOME: fakeHome,
              PATH: "/usr/bin:/bin",
              UV_CACHE_DIR: uvCache,
            },
            stdin: "one\ntwo\n",
          },
        );
        assert.strictEqual(outsidePathRun.exitCode, 0, outsidePathRun.stderr);
        assert.deepStrictEqual(JSON.parse(outsidePathRun.stdout.trim()), {
          argv: ["--label", "x y"],
          stdin: "one\ntwo\n",
          leaf_bin: yield* launcher(),
        });

        // 7. Without `uv`, a TypeScript script runs, and a Python one says how to get it.
        const bin = pathService.join(tmp, "bin");
        yield* fs.makeDirectory(bin);
        yield* fs.symlink(process.execPath, pathService.join(bin, "bun"));
        const withoutUv = {
          ...env,
          HOME: tmp,
          PATH: bin,
          UV: undefined,
          LEAF_TEST_DOTENV: undefined,
        };
        // A project's own `.env`, `bunfig.toml` and `tsconfig.json` say nothing to the script.
        const project = pathService.join(tmp, "project");
        yield* fs.makeDirectory(project);
        yield* fs.writeFileString(
          pathService.join(project, ".env"),
          "LEAF_TEST_DOTENV=leaked\n",
        );
        yield* fs.writeFileString(
          pathService.join(project, "bunfig.toml"),
          'preload = ["./absent.ts"]\n',
        );
        yield* fs.writeFileString(
          pathService.join(project, "tsconfig.json"),
          '{"compilerOptions": {"baseUrl": ".", "paths": {"*": ["./boom.ts"]}}}\n',
        );
        yield* fs.writeFileString(
          pathService.join(project, "boom.ts"),
          'throw new Error("boom");\n',
        );
        for (const args of [
          ["--help", "-n", "5", "--", "--flag"],
          ["--", "--stat"],
          ["--"],
          [],
        ]) {
          const ran = yield* runProcess(
            yield* launcher(),
            ["package", "run", "team-kit", "echo.ts", ...args],
            { cwd: project, env: withoutUv, stdin: "piped-body" },
          );
          assert.strictEqual(ran.exitCode, 7, ran.stderr);
          assert.deepStrictEqual(JSON.parse(ran.stdout), {
            argv: args,
            stdin: "piped-body",
            leaf_bin: yield* launcher(),
            dotenv: null,
          });
        }
        const python = yield* runMainProcess(
          ["package", "run", "team-kit", "echo.py"],
          {
            env: withoutUv,
          },
        );
        assert.strictEqual(python.exitCode, 1);
        assert.strictEqual(python.stdout, "");
        const { error } = JSON.parse(python.stderr);
        assert.include(error, "'echo.py' needs uv, and `uv` is no executable");
        assert.include(error, "curl -LsSf https://astral.sh/uv/install.sh | sh");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );

  it.live("declares RESULT schemas on `--help` for all `package` JSON commands", () =>
    Effect.gen(function* () {
      for (const sub of ["list", "init", "install", "check"] as const) {
        const res = yield* runMainCli(["package", sub, "--help"]);
        assert.strictEqual(res.exitCode, 0, res.stderr);
        assert.include(res.stdout, "RESULT");
      }
      const checkHelp = yield* runMainCli(["package", "check", "--help"]);
      assert.include(checkHelp.stdout, "--render");
      assert.include(checkHelp.stdout, "browser");
      assert.include(checkHelp.stdout, "null");
      const runHelp = yield* runMainCli(["package", "run", "--help"]);
      assert.strictEqual(runHelp.exitCode, 0, runHelp.stderr);
      assert.include(runHelp.stdout, "leaf package run");
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "`package check` passes all bundled packages, catches violations, fixes runtime property aberrations, and returns `status: 1` on refusals",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const bundledDir = pathService.join(root, "packages");
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-check-" });

        // 1. All bundled packages pass cleanly with 0 findings in-process, plus one cold CLI check.
        const bundledNames = (yield* fs.readDirectoryEntries(bundledDir))
          .filter((entry) => entry.type === "Directory")
          .map((entry) => entry.name)
          .sort();
        assert.isAtLeast(bundledNames.length, 18);
        for (const name of bundledNames) {
          const checked = yield* cmdPackageCheck(pathService.join(bundledDir, name));
          assert.deepStrictEqual(
            checked,
            { status: 0, findings: [], browser: null },
            name,
          );
        }
        const bundledCli = yield* runMainCli([
          "package",
          "check",
          pathService.join(bundledDir, bundledNames[0]!),
        ]);
        assert.strictEqual(
          bundledCli.exitCode,
          0,
          `${bundledNames[0]}: ${bundledCli.stderr}`,
        );
        assert.strictEqual(bundledCli.stderr, "");
        assert.deepStrictEqual(
          JSON.parse(bundledCli.stdout.trim()),
          { status: 0, findings: [], browser: null },
          bundledNames[0],
        );

        // 2. Starter package passes with 0 findings; violations surface as structured advice.
        const dirty = pathService.join(tmp, "dirty-kit");
        assert.strictEqual(
          (yield* runMainCli(["package", "init", dirty, "--widget", "lf-choice"]))
            .exitCode,
          0,
        );
        const made = yield* fs.stat(pathService.join(dirty, "widgets", "lf-choice.ts"));
        assert.strictEqual(made.mode & 0o777, 0o644);
        const clean = yield* runMainCli(["package", "check", dirty]);
        assert.strictEqual(clean.exitCode, 0, clean.stderr);
        assert.deepStrictEqual(JSON.parse(clean.stdout.trim()), {
          status: 0,
          findings: [],
          browser: null,
        });

        yield* fs.writeFileString(
          pathService.join(dirty, "defaults.css"),
          "@media (max-width: 600px) { lf-choice { color red; z-index: 99; background: var(--nonexistent); } }\n",
        );
        yield* fs.writeFileString(
          pathService.join(dirty, "widgets", "lf-choice.ts"),
          [
            "declare class LeafElement {}",
            "class Choice extends LeafElement {}",
            'localStorage.setItem("x", "1");',
            'window.addEventListener("keydown", () => {});',
          ].join("\n") + "\n",
        );
        const dirtyRes = yield* runMainCli(["package", "check", dirty]);
        assert.strictEqual(dirtyRes.exitCode, 0, dirtyRes.stderr);
        const dirtyJson = JSON.parse(dirtyRes.stdout.trim()) as {
          status: number;
          findings: ReadonlyArray<{
            code: string;
            values: Record<string, unknown>;
            text: string;
          }>;
          browser: null;
        };
        const codes = new Set(dirtyJson.findings.map((f) => f.code));
        for (const expected of [
          "unset-property",
          "css-dropped",
          "css-responsive-query",
          "css-page-layer-z-index",
          "js-widget-component",
          "js-widget-state",
          "js-widget-keyboard",
        ]) {
          assert.isTrue(codes.has(expected), `missing ${expected}: ${[...codes]}`);
        }
        for (const f of dirtyJson.findings) {
          assert.isNotEmpty(f.text);
        }

        // 3. Runtime-set property boundaries:
        //    - CLI flags (`--package`, `--quote`) and docstring/anchor prefixes
        //      (`--lf-pane-*`, `--lf-a*`) are NOT treated as runtime-set CSS properties.
        //    - Effect UI's documented `--anchor-width` IS recognized as runtime-set.
        const flagProps = pathService.join(tmp, "flag-props");
        yield* runMainCli(["package", "init", flagProps]);
        yield* fs.writeFileString(
          pathService.join(flagProps, "defaults.css"),
          ".x { width: var(--anchor-width); color: var(--package); background: var(--quote); border-color: var(--lf-pane-bogus); outline-color: var(--lf-accent-ink); }\n",
        );
        const flagRes = yield* runMainCli(["package", "check", flagProps]);
        assert.strictEqual(flagRes.exitCode, 0, flagRes.stderr);
        const flagJson = JSON.parse(flagRes.stdout.trim()) as {
          findings: ReadonlyArray<{
            code: string;
            values?: { property?: string };
          }>;
        };
        assert.deepStrictEqual(
          flagJson.findings.map((f) => [f.code, f.values?.property]),
          [
            ["unset-property", "--lf-accent-ink"],
            ["unset-property", "--lf-pane-bogus"],
            ["unset-property", "--package"],
            ["unset-property", "--quote"],
          ],
        );

        // 4. Refusals emit `status: 1` JSON on stdout with empty stderr and exit 1.
        const missingDir = pathService.join(tmp, "no-such-pkg");
        const missingRes = yield* runMainCli(["package", "check", missingDir]);
        assert.strictEqual(missingRes.exitCode, 1);
        assert.strictEqual(missingRes.stderr, "");
        const missingJson = JSON.parse(missingRes.stdout.trim()) as {
          status: number;
          findings: ReadonlyArray<{ code: string; text: string }>;
          browser: null;
        };
        assert.strictEqual(missingJson.status, 1);
        assert.strictEqual(missingJson.browser, null);
        assert.strictEqual(missingJson.findings[0]?.code, "package");

        const badReg = pathService.join(tmp, "bad-reg");
        yield* fs.makeDirectory(badReg);
        yield* fs.writeFileString(
          pathService.join(badReg, "registry.json"),
          JSON.stringify({ "lf-bad": { description: "" } }),
        );
        const badRegRes = yield* runMainCli(["package", "check", badReg]);
        assert.strictEqual(badRegRes.exitCode, 1);
        assert.strictEqual(badRegRes.stderr, "");
        const badRegJson = JSON.parse(badRegRes.stdout.trim()) as {
          status: number;
          findings: ReadonlyArray<{ code: string; at?: string; text: string }>;
          browser: null;
        };
        assert.strictEqual(badRegJson.status, 1);
        assert.strictEqual(badRegJson.browser, null);
        assert.strictEqual(badRegJson.findings[0]?.code, "invalid-declaration");
        assert.strictEqual(badRegJson.findings[0]?.at, "<lf-bad>");
        assert.include(badRegJson.findings[0]!.text, "refused so that");

        // 5. Bare imports in a package's JavaScript are left to the browser (#11297).
        const barePkg = pathService.join(tmp, "bare-pkg");
        yield* runMainCli(["package", "init", barePkg, "--widget", "lf-bare"]);
        yield* fs.remove(pathService.join(barePkg, "widgets", "lf-bare.ts"));
        yield* fs.writeFileString(
          pathService.join(barePkg, "widgets", "lf-bare.js"),
          'import "some-bare-pkg";\nexport default {};\n',
        );
        const bareRes = yield* runMainCli(["package", "check", barePkg]);
        assert.strictEqual(bareRes.exitCode, 0, bareRes.stdout);

        // 6. Unparsable JS in a widget module fails `package check` with `status: 1` and `js-syntax`.
        const badJsPkg = pathService.join(tmp, "bad-js-pkg");
        yield* runMainCli(["package", "init", badJsPkg, "--widget", "lf-broken"]);
        yield* fs.writeFileString(
          pathService.join(badJsPkg, "widgets", "lf-broken.ts"),
          "h.div.children(...items);\nexport const broken = ;\n",
        );
        const badJsRes = yield* runMainCli(["package", "check", badJsPkg]);
        assert.strictEqual(badJsRes.exitCode, 1, badJsRes.stdout);
        assert.strictEqual(badJsRes.stderr, "");
        const badJsJson = JSON.parse(badJsRes.stdout.trim()) as {
          status: number;
          findings: ReadonlyArray<{ code: string; severity: string; text: string }>;
          browser: null;
        };
        assert.strictEqual(badJsJson.status, 1);
        assert.strictEqual(badJsJson.browser, null);
        assert.strictEqual(badJsJson.findings[0]?.code, "js-syntax");
        assert.strictEqual(badJsJson.findings[0]?.severity, "error");
        assert.include(badJsJson.findings[0]!.text, "JavaScript syntax error");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );

  it.live(
    "`page check` lints local package copies and `page/widgets/` while skipping `page/helper.js`",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-page-check-lint-",
        });
        const env = { XDG_STATE_HOME: pathService.join(tmp, "state") };
        const write = Effect.fnUntraced(function* (rel: string, text: string) {
          const target = pathService.join(tmp, rel);
          yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
          yield* fs.writeFileString(target, text);
        });

        yield* write(
          "demo-kit/registry.json",
          JSON.stringify({
            "lf-chip": {
              description: "A demo chip.",
              example: '<lf-chip id="c1"></lf-chip>',
            },
          }),
        );
        yield* write(
          "demo-kit/defaults.css",
          "@media (max-width: 600px) { lf-chip { display: block; } }\n",
        );
        yield* write(
          "demo-kit/widgets/lf-chip.ts",
          `${starterWidgetModule("lf-chip")}\nexport const render = (h: any, items: any[]) => h.div.children(...items);\n`,
        );

        const pageDir = pathService.join(tmp, "demo-page");
        const initRes = yield* runBunWithStdin(
          ["page", "init", "--package", "reading", "--package", "./demo-kit", pageDir],
          { cwd: tmp, env },
        );
        assert.strictEqual(initRes.exitCode, 0, initRes.stdout + initRes.stderr);
        assert.deepStrictEqual(JSON.parse(initRes.stdout).packages, [
          "reading",
          "./package-copies/demo-kit",
        ]);

        yield* write(
          "demo-page/index.html",
          '<!doctype html><html lang="en"><head><title>Demo</title></head><body><main>' +
            '<h1 id="t">Demo</h1><lf-chip id="c1"></lf-chip>' +
            "</main></body></html>",
        );
        yield* write(
          "demo-page/page/registry.json",
          JSON.stringify({
            "lf-local": {
              description: "A page-local widget.",
              example: '<lf-local id="l1"></lf-local>',
            },
          }),
        );
        yield* write(
          "demo-page/page/widgets/lf-local.ts",
          'window.addEventListener("keydown", (_e: KeyboardEvent) => {});\n',
        );
        yield* write(
          "demo-page/page/helper.js",
          "export const saved = localStorage.getItem('demo');\n",
        );

        for (const command of ["check", "_lint-packages"]) {
          const res = yield* runMainCli(["page", command, pageDir], { env });
          assert.strictEqual(res.exitCode, 0, res.stdout + res.stderr);
          const { findings } = JSON.parse(res.stdout) as {
            findings: ReadonlyArray<{ code: string; text: string }>;
          };
          const codes = findings.map((f) => f.code);
          assert.includeMembers(codes, [
            "css-responsive-query",
            "js-children-spread",
            "js-widget-keyboard",
          ]);
          assert.notInclude(codes, "js-widget-state");
          const keyFinding = findings.find((f) => f.code === "js-widget-keyboard");
          assert.include(keyFinding!.text, "page/widgets/lf-local.ts:");
        }

        // Unstrippable TypeScript in `page/widgets/` surfaces once in both commands.
        yield* write(
          "demo-page/page/widgets/lf-local.ts",
          "enum Mode { Fast = 1 }\nexport default Mode.Fast;\n",
        );
        const checkBad = yield* runMainCli(["page", "check", pageDir], { env });
        assert.strictEqual(checkBad.exitCode, 1);
        const checkSyntax = (
          JSON.parse(checkBad.stdout) as {
            findings: ReadonlyArray<{ code: string; text: string }>;
          }
        ).findings.filter((f) => f.code === "js-syntax");
        assert.strictEqual(checkSyntax.length, 1);
        assert.include(checkSyntax[0]!.text, "lf-local.ts:1:");

        const lintBad = yield* runMainCli(["page", "_lint-packages", pageDir], { env });
        assert.strictEqual(lintBad.exitCode, 0, lintBad.stdout + lintBad.stderr);
        const lintSyntax = (
          JSON.parse(lintBad.stdout) as {
            findings: ReadonlyArray<{ code: string; text: string }>;
          }
        ).findings.filter((f) => f.code === "js-syntax");
        assert.strictEqual(lintSyntax.length, 1);
        assert.include(lintSyntax[0]!.text, "lf-local.ts:1:");
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    { tags: ["integration"] },
  );

  it.live("`page init --package ./kit` keeps the whole package a page draws with", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-pkg-copy-" });
      const kit = {
        "registry.json": "{}\n",
        "theme.css": ":root { --kit: 1; }\n",
        "widget-shadow.css": "lf-kit { color: teal; }\n",
        "defaults.css": '@import "./styles/part.css";\n',
        "overrides.css": "p { color: teal; }\n",
        "chrome.css": ".lf-bar { color: teal; }\n",
        "styles/part.css": '@import "./deeper.css";\n',
        "styles/deeper.css": "main { outline: 3px solid teal; }\n",
        "instructions/author.md": "Use the kit.\n",
        "widgets/kit.js": "export default 1;\n",
        "vendor/kit/one.js": "export const one = 1;\n",
      };
      const write = Effect.fnUntraced(function* (rel: string, text: string) {
        const target = pathService.join(cwd, "kit", rel);
        yield* fs.makeDirectory(pathService.dirname(target), { recursive: true });
        yield* fs.writeFileString(target, text);
      });
      yield* Effect.forEach(Object.entries(kit), ([rel, text]) => write(rel, text));
      const init = (...args: ReadonlyArray<string>) =>
        runBunWithStdin(["page", "init", "p", "--package", "./kit", ...args], {
          cwd,
          env: { XDG_STATE_HOME: pathService.join(cwd, "state") },
        });
      const copied = (rel: string) =>
        fs.readFileString(pathService.join(cwd, "p/package-copies/kit", rel));

      const made = yield* init();
      assert.strictEqual(made.exitCode, 0, made.stdout + made.stderr);
      for (const [rel, text] of Object.entries(kit)) {
        assert.strictEqual(yield* copied(rel), text);
      }

      const edited = "main { outline: 5px solid teal; }\n";
      yield* write("styles/deeper.css", edited);
      assert.isTrue(JSON.parse((yield* init("--dry-run")).stdout).changed);
      assert.strictEqual((yield* init()).exitCode, 0);
      assert.strictEqual(yield* copied("styles/deeper.css"), edited);
      assert.isFalse(JSON.parse((yield* init("--dry-run")).stdout).changed);
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "macOS sandbox-exec denials on `package` commands and `page state` return clean sandbox refusal JSON",
    () =>
      Effect.gen(function* () {
        const sandboxExec = Bun.which("sandbox-exec");
        if (sandboxExec === null) return;

        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const leafBin = yield* launcher();
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-sandbox-" });
        const denied = pathService.join(tmp, "denied");
        yield* fs.makeDirectory(denied);
        const deniedReal = yield* fs.realPath(denied);
        const sourcePkg = pathService.join(tmp, "ok-kit");
        const initOk = yield* runMainCli(["package", "init", sourcePkg]);
        assert.strictEqual(initOk.exitCode, 0, initOk.stderr);

        const profile = `(version 1)(allow default)(deny file-write* (subpath "${deniedReal}"))`;
        const codexEnv = {
          SANDBOX_RUNTIME: undefined,
          CODEX_SANDBOX: "seatbelt",
          XDG_STATE_HOME: pathService.join(deniedReal, "state"),
          LEAF_STDERR_APART: "0",
        };

        // `bin/leaf package init` denied inside Seatbelt -> clean JSON refusal with Codex remedy.
        const initDenied = yield* runProcess(
          sandboxExec,
          [
            "-p",
            profile,
            leafBin,
            "package",
            "init",
            pathService.join(deniedReal, "kit"),
          ],
          { env: codexEnv },
        );
        assert.strictEqual(initDenied.exitCode, 1);
        assert.strictEqual(initDenied.stderr, "");
        const initJson = JSON.parse(initDenied.stdout.trim()) as {
          error: string;
          findings: ReadonlyArray<unknown>;
        };
        assert.deepStrictEqual(initJson.findings, []);
        assert.include(initJson.error, "EPERM");
        assert.include(initJson.error, "(CODEX_SANDBOX=seatbelt)");

        // `bin/leaf package install` denied writing state home -> clean JSON refusal.
        const installDenied = yield* runProcess(
          sandboxExec,
          ["-p", profile, leafBin, "package", "install", sourcePkg],
          { env: codexEnv },
        );
        assert.strictEqual(installDenied.exitCode, 1);
        assert.strictEqual(installDenied.stderr, "");
        const installJson = JSON.parse(installDenied.stdout.trim()) as {
          error: string;
          findings: ReadonlyArray<unknown>;
        };
        assert.deepStrictEqual(installJson.findings, []);
        assert.include(installJson.error, "EPERM");
        assert.include(installJson.error, "(CODEX_SANDBOX=seatbelt)");

        const page = pathService.join(deniedReal, "page");
        const pageOk = yield* runMainCli(["page", "init", page], {
          env: { XDG_STATE_HOME: codexEnv.XDG_STATE_HOME },
        });
        assert.strictEqual(pageOk.exitCode, 0, pageOk.stderr);
        const stateDenied = yield* runProcess(
          sandboxExec,
          ["-p", profile, leafBin, "page", "state", page],
          { env: codexEnv },
        );
        assert.strictEqual(stateDenied.exitCode, 1);
        const stateJson = JSON.parse(stateDenied.stdout.trim()) as { error: string };
        assert.notInclude(stateJson.error, "not an initialized");
        assert.include(stateJson.error, "(CODEX_SANDBOX=seatbelt)");

        // Direct Bun invocation under SANDBOX_RUNTIME=1 -> clean JSON refusal with Claude remedy.
        const mainTs = yield* getMainTs;
        const claudeDenied = yield* runProcess(
          sandboxExec,
          [
            "-p",
            profile,
            process.execPath,
            "--no-install",
            mainTs,
            "package",
            "install",
            sourcePkg,
          ],
          {
            env: {
              SANDBOX_RUNTIME: "1",
              CODEX_SANDBOX: undefined,
              CODEX_SANDBOX_NETWORK_DISABLED: undefined,
              XDG_STATE_HOME: pathService.join(deniedReal, "state"),
              LEAF_STDERR_APART: "0",
            },
          },
        );
        assert.strictEqual(claudeDenied.exitCode, 1);
        assert.strictEqual(claudeDenied.stderr, "");
        const claudeJson = JSON.parse(claudeDenied.stdout.trim()) as {
          error: string;
          findings: ReadonlyArray<unknown>;
        };
        assert.deepStrictEqual(claudeJson.findings, []);
        assert.include(claudeJson.error, "EPERM");
        assert.include(
          claudeJson.error,
          "(SANDBOX_RUNTIME=1), so Claude Code must run it outside",
        );
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
