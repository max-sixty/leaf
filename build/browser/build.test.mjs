import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { adapt, seam } from "../vendor.mjs";
import { buildOutputs, checkOutputs, compilerPaths } from "./build.mjs";
import { bundledPackages, checkModule } from "./shipped.mjs";

const outputs = await buildOutputs();
const root = fileURLToPath(new URL("../../", import.meta.url));
const vendor = "browser/vendor";
const read = (name) => outputs.get(`${vendor}/${name}`).toString();

test("compiler paths discover package modules and type the framework's bundles", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-compiler-paths-"));
  context.after(() => rm(scratch, { recursive: true }));
  const put = async (name, text) => {
    const destination = path.join(scratch, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, text);
  };
  const config = JSON.parse(
    await readFile(
      new URL("../../browser/types/tsconfig.json", import.meta.url),
      "utf8",
    ),
  );
  config.compilerOptions.types = [];
  config.compilerOptions.noUncheckedSideEffectImports = true;
  config.include = ["imports.ts"];
  await put("browser/types/tsconfig.json", JSON.stringify(config));
  await put(
    "browser/types/signals-core.d.ts",
    "export declare const count: (value: number) => number;\n",
  );
  await put("browser/vendor/signals-core.js", "export const count = 1;\n");
  await put("packages/playground/vendor/playground-support.js", "void 0;\n");
  await put("packages/playwright/widgets/lf-trace.js", "export const trace = 1;\n");
  await put(
    "browser/types/imports.ts",
    `
import { count } from "/vendor/signals-core.js";
import "/vendor/playground-support.js";
import { trace } from "/widgets/lf-trace.js";
import { future } from "/vendor/lf-future.js";
import { widget } from "/widgets/lf-future.js";
count(trace + future + widget);
// @ts-expect-error The bundle reads as its declaration, not as the minified module.
count("wrong");
`,
  );
  const check = () =>
    spawnSync(
      process.execPath,
      [
        path.join(root, "node_modules/typescript/bin/tsc"),
        "--project",
        path.join(scratch, "browser/types/tsconfig.json"),
        "--pretty",
        "false",
      ],
      { encoding: "utf8" },
    );
  await put("browser/types/tsconfig.paths.json", await compilerPaths(scratch));
  const missing = check();
  assert.equal(missing.status, 1, missing.stdout + missing.stderr);
  assert.match(missing.stdout, /Cannot find module '\/vendor\/lf-future.js'/);
  assert.match(missing.stdout, /Cannot find module '\/widgets\/lf-future.js'/);
  assert.doesNotMatch(
    missing.stdout,
    /Cannot find module '\/(?:vendor\/playground-support|widgets\/lf-trace)/,
  );

  await put("packages/future/vendor/lf-future.js", "export const future = 2;\n");
  await put("packages/future/widgets/lf-future.js", "export const widget = 3;\n");
  await put("browser/types/tsconfig.paths.json", await compilerPaths(scratch));
  const discovered = check();
  assert.equal(discovered.status, 0, discovered.stdout + discovered.stderr);
});

test("unimported browser and package modules are strict without a pragma", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-runtime-strict-"));
  context.after(() => rm(scratch, { recursive: true }));
  const typeRoot = path.join(scratch, "browser/types");
  await mkdir(typeRoot, { recursive: true });
  await writeFile(
    path.join(typeRoot, "tsconfig.json"),
    await readFile(new URL("../../browser/types/tsconfig.json", import.meta.url)),
  );
  await writeFile(
    path.join(typeRoot, "tsconfig.paths.json"),
    JSON.stringify({ compilerOptions: { types: [] } }),
  );
  const files = [
    "browser/runtime/unimported.js",
    "packages/example/widgets/unimported.js",
    "build/entries/example/unimported.mjs",
  ];
  for (const file of files) {
    await mkdir(path.dirname(path.join(scratch, file)), { recursive: true });
    await writeFile(
      path.join(scratch, file),
      "export const read = (value) => value;\n",
    );
  }
  const check = () =>
    spawnSync(
      process.execPath,
      [
        path.join(root, "node_modules/typescript/bin/tsc"),
        "--project",
        path.join(typeRoot, "tsconfig.json"),
        "--pretty",
        "false",
      ],
      { encoding: "utf8" },
    );
  const untyped = check();
  assert.equal(untyped.status, 1, untyped.stdout + untyped.stderr);
  for (const file of files) assert.ok(untyped.stdout.includes(file));
  assert.match(untyped.stdout, /Parameter 'value' implicitly has an 'any' type/);
  for (const file of files)
    await writeFile(
      path.join(scratch, file),
      "/** @param {string} value */\nexport const read = (value) => value;\n",
    );
  const typed = check();
  assert.equal(typed.status, 0, typed.stdout + typed.stderr);
});

test("effect-tsgo enforces Effect diagnostics under browser/types/tsconfig.json", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-effect-tsgo-"));
  context.after(() => rm(scratch, { recursive: true }));
  const config = JSON.parse(
    await readFile(
      new URL("../../browser/types/tsconfig.json", import.meta.url),
      "utf8",
    ),
  );
  delete config.extends;
  config.compilerOptions.paths = {
    "/vendor/effect-ui.js": [path.join(root, "build/entries/effect-ui/entry.mjs")],
  };
  config.include = ["probe.ts"];
  await writeFile(path.join(scratch, "tsconfig.json"), JSON.stringify(config));
  const check = () =>
    spawnSync(
      process.execPath,
      [
        path.join(root, "node_modules/@effect/tsgo/dist/effect-tsgo.cjs"),
        "tsc",
        "--project",
        path.join(scratch, "tsconfig.json"),
        "--pretty",
        "false",
      ],
      { encoding: "utf8" },
    );

  // `Effect.never` yielded without `return` triggers `effect(missingReturnYieldStar)`.
  await writeFile(
    path.join(scratch, "probe.ts"),
    `import { Effect } from "/vendor/effect-ui.js";
export const broken = Effect.gen(function* () {
  yield* Effect.never;
});
`,
  );
  const broken = check();
  assert.equal(broken.status, 1, broken.stdout + broken.stderr);
  assert.match(broken.stdout, /missingReturnYieldStar/);

  await writeFile(
    path.join(scratch, "probe.ts"),
    `import { Effect } from "/vendor/effect-ui.js";
export const fixed = Effect.gen(function* () {
  return yield* Effect.never;
});
`,
  );
  const fixed = check();
  assert.equal(fixed.status, 0, fixed.stdout + fixed.stderr);
});

test("locked source reproduces the complete committed output", async () => {
  const rebuilt = await buildOutputs();
  assert.deepEqual(rebuilt, outputs);
  await checkOutputs(outputs);
  assert.ok(read("signals-core.LICENSES.txt").includes("===== @preact/signals-core "));
});

test("checking stale output refuses it without changing any bytes", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-browser-build-"));
  context.after(() => rm(scratch, { recursive: true }));
  for (const [name, bytes] of outputs) {
    const destination = path.join(scratch, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, bytes);
  }
  await checkOutputs(outputs, scratch);
  const paths = "browser/types/tsconfig.paths.json";
  await writeFile(path.join(scratch, paths), "{}\n");
  await assert.rejects(checkOutputs(outputs, scratch), /tsconfig\.paths\.json/);
  assert.equal(await readFile(path.join(scratch, paths), "utf8"), "{}\n");
  await writeFile(path.join(scratch, paths), outputs.get(paths));
  const module = path.join(scratch, vendor, "signals-core.js");
  const stale = Buffer.from("export const stale = true;\n");
  await writeFile(module, stale);
  await assert.rejects(
    checkOutputs(outputs, scratch),
    /Stale browser output.*\n.*signals-core\.js/s,
  );
  assert.deepEqual(await readFile(module), stale);
  await rm(module);
  await assert.rejects(checkOutputs(outputs, scratch), /signals-core\.js/);
  await writeFile(module, outputs.get(`${vendor}/signals-core.js`));
  // A module whose source is gone is stale too.
  await writeFile(path.join(scratch, vendor, "removed.js"), "");
  await assert.rejects(checkOutputs(outputs, scratch), /vendor\/removed\.js/);
  await rm(path.join(scratch, vendor, "removed.js"));
  // So is any file in a package's vendor directory that no build writes.
  const chunk = "packages/diagram/vendor/chunk-removed.js";
  await writeFile(path.join(scratch, chunk), "");
  await assert.rejects(checkOutputs(outputs, scratch), new RegExp(chunk));
  await rm(path.join(scratch, chunk));
  // And a module compiled from TypeScript the build no longer compiles.
  const compiled = "browser/runtime/removed.js";
  await writeFile(
    path.join(scratch, compiled),
    "/* Compiled from removed.ts by build/typescript.mjs; edit that file. */\n",
  );
  await assert.rejects(checkOutputs(outputs, scratch), new RegExp(compiled));
  await rm(path.join(scratch, compiled));
  // A compiled module edited apart from its TypeScript asks for the edit in the .ts.
  const edited = "browser/runtime/state/tab-store.js";
  await writeFile(path.join(scratch, edited), `${outputs.get(edited)}// edited\n`);
  await assert.rejects(
    checkOutputs(outputs, scratch),
    /Move any change made in the \.js.*\n.*state\/tab-store\.js/s,
  );
});

test("an upstream adaptation fails the build once its seam or its module moves", async () => {
  const bundle = (adaptations) =>
    build({
      stdin: {
        contents: 'export { diffArrays } from "diff/lib/diff/array.js";',
        resolveDir: root,
      },
      absWorkingDir: root,
      bundle: true,
      format: "esm",
      write: false,
      logLevel: "silent",
      plugins: [adapt(adaptations)],
    });
  const file = /diff[/\\]libesm[/\\]diff[/\\]array\.js$/;
  const edited = await bundle([
    { file, edit: (source) => seam(source, "arrayDiff.diff(", "arrayDiff.leaf(", "x") },
  ]);
  assert.match(edited.outputFiles[0].text, /arrayDiff\.leaf\(/);
  await assert.rejects(
    bundle([{ file, edit: (source) => seam(source, "class Missing", "", "Array") }]),
    /Array seam changed: class Missing/,
  );
  await assert.rejects(
    bundle([
      { file, edit: (source) => source },
      { file: /moved\.js$/, edit: (s) => s },
    ]),
    /no module matches adaptation \/moved\\\.js\$\//,
  );
});

test("the bundle gate reads the parsed module, not its text", () => {
  for (const [source, reason] of [
    ['import { Html } from "pkg";', 'imports "pkg", not a local path'],
    ['export { Html } from "https://cdn.example/pkg.js";', "not a local path"],
    ['export * from "//cdn.example/pkg.js";', "not a local path"],
    ['import("./late.js");', "import() loads a module at run time"],
    ['require("pkg");', "require() loads a module at run time"],
  ]) {
    assert.throws(
      () => checkModule(`const a = 1;\n${source}`, "x.js"),
      (error) =>
        error instanceof Error &&
        error.message.startsWith("x.js:2: ") &&
        error.message.includes(reason) &&
        error.message.endsWith("which an export cannot load"),
      source,
    );
  }
  checkModule('import { Html } from "./effect-ui.js";');
  checkModule('new Function("return 1")();');
  checkModule('import { Html } from "/vendor/effect-ui.js"; export * from "../a.js";');
  // Pierre's TextMate grammars carry it as data.
  checkModule('export const grammar = { begin: "import\\\\(", end: "require(x)" };');
});

test("an element with id=process leaves syntax highlighting working", () => {
  // A page's named elements are globals, so `process` can be one, with no `env`.
  const script = `
    const node = process;
    Object.defineProperty(globalThis, "process", { value: {}, configurable: true });
    const syntax = await import(${JSON.stringify(`${root}${vendor}/syntax.esm.js`)});
    const python = await import(${JSON.stringify(`${root}${vendor}/syntax/python.js`)});
    await syntax.registerLanguage("python", python.default);
    const { tokens } = await syntax.tokenize("x = 1\\n", "python");
    Object.defineProperty(globalThis, "process", { value: node });
    console.log(tokens.map((token) => token.text).join(""));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  });
  assert.equal(run.stderr, "");
  assert.equal(run.stdout, "x = 1\n\n");
});

test("Trees search hides every nonmatch and restores an empty query", async () => {
  // Exercise the actual shipped dependency, including its build adaptations.
  const bundle = outputs.get("packages/file-tree/vendor/pierre-trees.esm.js");
  const { FileTree } = await import(
    `data:text/javascript;base64,${bundle.toString("base64")}`
  );
  const tree = new FileTree({
    paths: ["README.md", "src/main.py"],
    initialExpansion: "open",
    search: true,
  });
  try {
    const visible = () =>
      tree.getVisibleRows(0, tree.getVisibleCount() - 1).map(({ path }) => path);
    const unfiltered = visible();
    tree.setSearch("main");
    assert.deepEqual(visible(), ["src/", "src/main.py"]);
    tree.setSearch("not-a-file");
    assert.deepEqual(tree.getSearchMatchingPaths(), []);
    assert.deepEqual(visible(), []);
    tree.setSearch("");
    assert.deepEqual(visible(), unfiltered);
  } finally {
    tree.cleanUp();
  }
});

test("notices name the packages whose code reached an output", async () => {
  // a: read and shaken out; @s/b: reached, with its dependency c beside it;
  // d: a dependency of c that c's prebuilt file inlines, and e one of d's;
  // f: a dependency of @s/b that ships nowhere.
  const w = realpathSync(await mkdtemp(path.join(tmpdir(), "leaf-notices-")));
  const manifest = async (dir, dependencies = {}) => {
    await mkdir(path.join(w, dir), { recursive: true });
    await writeFile(
      path.join(w, dir, "package.json"),
      JSON.stringify({ dependencies }),
    );
  };
  try {
    await manifest("node_modules/a");
    await manifest("node_modules/@s/b", { c: "1", f: "1" });
    await manifest("node_modules/@s/b/node_modules/c", { d: "1" });
    await manifest("node_modules/d", { e: "1" });
    await manifest("node_modules/e");
    await manifest("node_modules/f");
    const metafile = {
      inputs: { "node_modules/a/x.js": {}, "node_modules/@s/b/y.js": {} },
      outputs: {
        "out.js": {
          inputs: {
            "node_modules/a/x.js": { bytesInOutput: 0 },
            "node_modules/@s/b/node_modules/c/z.js": { bytesInOutput: 3 },
            "node_modules/@s/b/y.js": { bytesInOutput: 5 },
            "entry.mjs": { bytesInOutput: 9 },
          },
        },
        "out.js.map": { inputs: {} },
      },
    };
    const reached = [`${w}/node_modules/@s/b`, `${w}/node_modules/@s/b/node_modules/c`];
    assert.deepEqual(bundledPackages(metafile, w), reached);
    assert.deepEqual(bundledPackages(metafile, w, ["d", "e"]), [
      ...reached,
      `${w}/node_modules/d`,
      `${w}/node_modules/e`,
    ]);
    assert.throws(() => bundledPackages(metafile, w, ["g"]), /inlined g/);
  } finally {
    await rm(w, { recursive: true, force: true });
  }
});
