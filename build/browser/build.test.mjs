import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import test, { after, before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { build } from "esbuild";
import { parseSync } from "oxc-parser";
import { adapt, serverVendorOutputs } from "../vendor.mjs";
import { checkOutputs, compilerPaths } from "./build.mjs";
import { bundledPackages, checkModule } from "./shipped.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const vendor = "browser/vendor";

test("compiler paths discover package modules", async (context) => {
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
  await put("packages/playground/vendor/playground-support.js", "void 0;\n");
  await put("packages/playwright/widgets/lf-trace.js", "export const trace = 1;\n");
  await put(
    "browser/types/imports.ts",
    `
import "/vendor/playground-support.js";
import { trace } from "/widgets/lf-trace.js";
import { future } from "/vendor/lf-future.js";
import { widget } from "/widgets/lf-future.js";
void (trace + future + widget);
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
  assert.notEqual(missing.status, 0, missing.stdout + missing.stderr);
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
    "browser/runtime/unimported.ts",
    "packages/example/widgets/unimported.ts",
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
  assert.notEqual(untyped.status, 0, untyped.stdout + untyped.stderr);
  for (const file of files) assert.ok(untyped.stdout.includes(file));
  assert.match(untyped.stdout, /Parameter 'value' implicitly has an 'any' type/);
  for (const file of files)
    await writeFile(
      path.join(scratch, file),
      file.endsWith(".ts")
        ? "export const read = (value: string) => value;\n"
        : "/** @param {string} value */\nexport const read = (value) => value;\n",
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
  assert.notEqual(broken.status, 0, broken.stdout + broken.stderr);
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

test("the shipped notices include Effect", async () => {
  const notices = await readFile(
    path.join(root, vendor, "effect-ui.LICENSES.txt"),
    "utf8",
  );
  assert.ok(notices.includes("===== effect "));
});

test("server vendor bundles are deterministic, carry notices, and import only builtins", async () => {
  const [first, second] = await Promise.all([
    serverVendorOutputs(),
    serverVendorOutputs(),
  ]);
  assert.deepEqual([...first.keys()].sort(), [...second.keys()].sort());
  // With the slash, a home of `/root` isn't found in `notifications/roots/list_changed`.
  const hostNeedles = ["/Users/", `${root.replace(/\/$/, "")}/`, `${homedir()}/`];
  for (const [file, bytes] of first) {
    assert.ok(bytes.equals(second.get(file)), `${file} should be deterministic`);
    if (file.endsWith(".js")) {
      const text = bytes.toString();
      const parsed = parseSync(file, text);
      assert.deepEqual(parsed.errors, []);
      for (const imp of parsed.module.staticImports)
        assert.match(
          imp.moduleRequest.value,
          /^(?:bun|(?:node|bun):)/,
          `unexpected non-builtin import ${imp.moduleRequest.value} in ${file}`,
        );
      for (const needle of hostNeedles)
        assert.ok(
          !text.includes(needle),
          `host path leak ${JSON.stringify(needle)} in ${file}`,
        );
      if (file === "server/vendor/playwright-core.js") {
        // Playwright's prebuilt utilsBundle uses `"node_modules/..."` CJS keys and
        // stack-trace filters, never runtime imports/requires of node_modules.
        assert.doesNotMatch(
          text,
          /\b(?:import|require)\s*\(\s*["'`][^"'`]*node_modules/,
          `runtime node_modules load in ${file}`,
        );
      } else {
        assert.ok(!text.includes("node_modules"), `node_modules leak in ${file}`);
      }
    }
  }
  const effectNotices = first.get("server/vendor/effect.LICENSES.txt").toString();
  assert.ok(effectNotices.includes("===== effect "));
  assert.ok(effectNotices.includes("===== @effect/platform-bun "));
  const parse5Notices = first.get("server/vendor/parse5.LICENSES.txt").toString();
  assert.ok(parse5Notices.includes("===== parse5 "));
  const pwNotices = first.get("server/vendor/playwright-core.LICENSES.txt").toString();
  assert.ok(pwNotices.includes("===== playwright-core "));
  assert.ok(pwNotices.includes("===== playwright-core: ThirdPartyNotices.txt ====="));
  assert.ok(
    pwNotices.includes("===== playwright-core: lib/utilsBundle.js.LICENSE ====="),
  );
  assert.ok(pwNotices.includes("===== playwright-core: lib/webp_codec.LICENSE ====="));
  const tsconfig = JSON.parse(first.get("server/vendor/tsconfig.json").toString());
  assert.deepEqual(tsconfig.compilerOptions.paths["playwright-core"], [
    "./playwright-core.js",
  ]);
});

test("server vendor gate allows literal relative and approved vendor dynamic imports only", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-server-vendor-gate-"));
  context.after(() => rm(scratch, { recursive: true, force: true }));
  await mkdir(path.join(scratch, "server"), { recursive: true });

  // Missing production entry fails loudly instead of silently disappearing.
  await assert.rejects(serverVendorOutputs(scratch), /server\/main\.ts/);

  await writeFile(path.join(scratch, "server/helper.ts"), "export const x = 1;\n");
  await writeFile(
    path.join(scratch, "server/main.ts"),
    'export const load = () => import("./helper.ts");\n',
  );
  const localAllowed = await serverVendorOutputs(scratch, ["server/main.ts"]);
  assert.ok(localAllowed.has("server/vendor/tsconfig.json"));

  /** @type {ReadonlyArray<readonly [string, string, RegExp]>} */
  const refusedCases = [
    [
      "other package",
      'export const load = () => import("other-pkg");\n',
      /only literal relative imports and approved vendor specifiers are allowed/,
    ],
    [
      "computed variable",
      "export const load = (spec: string) => import(spec);\n",
      /forbids non-literal dynamic import/,
    ],
    [
      "constant-folded string",
      'export const load = () => import("playwright-" + "core");\n',
      /forbids non-literal dynamic import/,
    ],
  ];
  for (const [label, source, pattern] of refusedCases) {
    await writeFile(path.join(scratch, "server/main.ts"), source);
    await assert.rejects(
      serverVendorOutputs(scratch, ["server/main.ts"]),
      pattern,
      `expected dynamic-import gate to refuse ${label}`,
    );
  }
});

test("server/main.ts --root does not load server/vendor/playwright-core.js", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-lazy-playwright-"));
  context.after(() => rm(scratch, { recursive: true, force: true }));
  const sentinel = path.join(scratch, "playwright-sentinel.js");
  await writeFile(
    sentinel,
    'throw new Error("playwright-core must not be loaded by --root");\n',
  );
  const vendorConfig = JSON.parse(
    await readFile(path.join(root, "server/vendor/tsconfig.json"), "utf8"),
  );
  const paths = Object.fromEntries(
    Object.entries(vendorConfig.compilerOptions.paths).map(([spec, targets]) => [
      spec,
      spec === "playwright-core"
        ? [sentinel]
        : targets.map((target) => path.resolve(root, "server/vendor", target)),
    ]),
  );
  const overridePath = path.join(scratch, "tsconfig.json");
  await writeFile(overridePath, JSON.stringify({ compilerOptions: { paths } }));

  const run = spawnSync(
    "bun",
    [
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${overridePath}`,
      path.join(root, "server/main.ts"),
      "--root",
    ],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stderr, "");
  assert.equal(run.stdout.trim(), realpathSync(root));
});

test("checking stale output refuses it without changing any bytes", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-browser-build-"));
  context.after(() => rm(scratch, { recursive: true }));
  const paths = "browser/types/tsconfig.paths.json";
  const edited = "browser/runtime/state/tab-store.js";
  const chunk = "packages/diagram/vendor/chunk-removed.js";
  await mkdir(path.dirname(path.join(scratch, chunk)), { recursive: true });
  const outputs = new Map();
  for (const name of [paths, edited, `${vendor}/effect-ui.js`]) {
    const bytes = await readFile(path.join(root, name));
    outputs.set(name, bytes);
    const destination = path.join(scratch, name);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, bytes);
  }
  await checkOutputs(outputs, scratch);
  await writeFile(path.join(scratch, paths), "{}\n");
  await assert.rejects(checkOutputs(outputs, scratch), /tsconfig\.paths\.json/);
  assert.equal(await readFile(path.join(scratch, paths), "utf8"), "{}\n");
  await writeFile(path.join(scratch, paths), outputs.get(paths));
  const module = path.join(scratch, vendor, "effect-ui.js");
  const stale = Buffer.from("export const stale = true;\n");
  await writeFile(module, stale);
  await assert.rejects(
    checkOutputs(outputs, scratch),
    /Stale browser output.*\n.*effect-ui\.js/s,
  );
  assert.ok((await readFile(module)).equals(stale), module);
  await rm(module);
  await assert.rejects(checkOutputs(outputs, scratch), /effect-ui\.js/);
  await writeFile(module, outputs.get(`${vendor}/effect-ui.js`));
  // A module whose source is gone is stale too.
  await writeFile(path.join(scratch, vendor, "removed.js"), "");
  await assert.rejects(checkOutputs(outputs, scratch), /vendor\/removed\.js/);
  await rm(path.join(scratch, vendor, "removed.js"));
  // So is any file in a package's vendor directory that no build writes.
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
  await writeFile(path.join(scratch, edited), `${outputs.get(edited)}// edited\n`);
  await assert.rejects(
    checkOutputs(outputs, scratch),
    /Move any change made in the \.js.*\n.*state\/tab-store\.js/s,
  );
});

test("an upstream adaptation fails the build once its text or its module moves", async () => {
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
    { file, edits: [["arrayDiff.diff(", "arrayDiff.leaf("]] },
  ]);
  assert.match(edited.outputFiles[0].text, /arrayDiff\.leaf\(/);
  await assert.rejects(
    bundle([{ file, edits: [["class Missing", ""]] }]),
    /array\\\.js\$\/ no longer holds 1 of: class Missing/,
  );
  await assert.rejects(
    bundle([
      { file, edits: [] },
      { file: /moved\.js$/, edits: [] },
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
  const { FileTree } = await import(
    new URL("../../packages/file-tree/vendor/pierre-trees.esm.js", import.meta.url).href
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

describe("effect-ui bundle adaptations", () => {
  const flush = () =>
    new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
  /** @type {any} */
  let ui;

  before(async () => {
    GlobalRegistrator.register({ url: "https://leaf.test/" });
    ui = await import(
      new URL("../../browser/vendor/effect-ui.js", import.meta.url).href
    );
  });

  after(async () => {
    await GlobalRegistrator.unregister();
  });

  test("Atom.batch skips unobserved lazy rebuilds while running written Atom.fnSync", () => {
    const { Atom, AtomRegistry, Option } = ui;
    const registry = AtomRegistry.make();
    const base = Atom.make(0).pipe(Atom.keepAlive);
    let idleBuilds = 0;
    const idle = Atom.make((get) => {
      idleBuilds++;
      return get(base) + 1;
    }).pipe(Atom.keepAlive);
    assert.equal(registry.get(idle), 1);
    idleBuilds = 0;
    Atom.batch(() => {
      registry.set(base, 2);
    });
    assert.equal(idleBuilds, 0, "unobserved lazy atom rebuilt eagerly in Atom.batch");
    assert.equal(registry.get(idle), 3);
    assert.equal(idleBuilds, 1);

    // Chained unobserved atoms stay stale through Atom.batch and read back accurately.
    let chain = base;
    for (let i = 0; i < 100; i++) {
      const parent = chain;
      chain = Atom.make((get) => get(parent) + 1).pipe(Atom.keepAlive);
      registry.get(chain);
    }
    Atom.batch(() => {
      registry.set(base, 10);
    });
    assert.equal(registry.getNodes().get(chain)?.currentState(), "stale");
    assert.equal(registry.get(chain), 110);

    // 4,000-deep chain invalidates iteratively during Atom.batch (batchRebuildNode
    // rather than recursive propagate) and reads back cleanly bottom-up.
    const deep = [];
    let tail = base;
    for (let i = 0; i < 4000; i++) {
      const parent = tail;
      tail = Atom.make((get) => get(parent) + 1).pipe(Atom.keepAlive);
      deep.push(tail);
      registry.get(tail);
    }
    Atom.batch(() => {
      registry.set(base, 20);
    });
    assert.equal(registry.getNodes().get(tail)?.currentState(), "stale");
    for (const atom of deep) registry.get(atom);
    assert.equal(registry.get(tail), 4020);

    // Unsubscribed Atom.fnSync written in a batch still runs once at commit.
    const src = Atom.make(0);
    let fnRuns = 0;
    const fn = Atom.fnSync((n, get) => {
      fnRuns++;
      return n + get(src);
    });
    Atom.batch(() => {
      registry.set(fn, 1);
      registry.set(src, 10);
    });
    assert.equal(fnRuns, 1, "unsubscribed Atom.fnSync must run once at batch commit");
    assert.deepEqual(registry.get(fn), Option.some(11));
  });

  test("dirty ancestor retires slotted child before click runs", async () => {
    const {
      Atom,
      AtomRegistry,
      BrowserHost,
      Effect,
      Exit,
      Html,
      Schema,
      Scope,
      UiAtom,
      UiSchema,
    } = ui;
    const reg = AtomRegistry.make();
    const SlotBox = Html.component({
      name: "SlotBox",
      model: Schema.Null,
      message: Schema.Never,
      slots: ["body"],
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.div.class("slot-box").children(h.slots.body),
    });

    const showAtom = Atom.make(true).pipe(Atom.keepAlive);
    const Show = UiAtom.share(showAtom, { name: "TestShow" });
    let innerClicks = 0;
    const InnerMsg = UiSchema.TaggedEnum({ Click: {} });
    const Inner = Html.component({
      name: "Inner",
      model: Schema.Null,
      message: InnerMsg,
    }).make({
      init: () => null,
      update: {
        Click: ($) => {
          innerClicks++;
          return $.model;
        },
      },
      view: (h) =>
        h.button.attr("id", "inner-btn").on("click", InnerMsg.Click()).children("go"),
    });
    const Outer = Html.component({
      name: "Outer",
      model: Schema.Null,
      message: Schema.Never,
      reads: { show: Show },
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        SlotBox(h, {
          slots: {
            body: h.reads.show
              ? Inner(h, {})
              : h.span.attr("id", "gone").children("gone"),
          },
        }),
    });
    const host2 = globalThis.document.createElement("div");
    globalThis.document.body.append(host2);
    const scope2 = Scope.makeUnsafe();
    Effect.runSync(
      BrowserHost.mountEffect(Outer, {}, host2, { head: false }).pipe(
        Effect.provideService(AtomRegistry.AtomRegistry, reg),
        Scope.provide(scope2),
      ),
    );
    const btn = /** @type {HTMLElement} */ (host2.querySelector("#inner-btn"));
    reg.set(showAtom, false);
    btn.click();
    await flush();
    assert.equal(
      innerClicks,
      0,
      "dirty slotted ancestor must render and retire closed child before click runs",
    );
    assert.equal(host2.querySelector("#gone").textContent, "gone");
    Effect.runSync(Scope.close(scope2, Exit.void));
    host2.remove();
  });

  test("sharedRun tree.drawn hides and restores nested bound descendants", async () => {
    const { AtomRegistry, BrowserHost, Component, Effect, Exit, Html, Schema, Scope } =
      ui;
    const reg = AtomRegistry.make();
    const Lane = Html.component({
      name: "Lane",
      props: Schema.Struct({ name: Schema.String }),
      model: Schema.Null,
      message: Schema.Never,
      shares: {
        value: ({ props }) => props.name,
        schema: Schema.String,
        collects: { schema: Schema.String },
      },
    }).make({
      init: () => null,
      update: {},
      parts: (p) => ({ collected: p.collected }),
    });
    const Grand = Html.component({
      name: "Grand",
      props: Schema.Struct({ id: Schema.String }),
      model: Schema.Null,
      message: Schema.Never,
      reads: {
        lane: {
          provider: Lane,
          report: (_model, props) => `grand:${props.id}`,
        },
      },
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.span.attr("data-grand", h.reads.lane).children(h.props.id),
    });
    // Grand stays bound inside Card without being placed by Card's view, so unplacing
    // Card triggers only `tree.drawn(Card, false)` and never `tree.drawn(Grand, false)`.
    // Hiding Grand therefore proves `byBound` indexes every bound ancestor, not only the
    // nearest one.
    const Card = Html.component({
      name: "Card",
      props: Schema.Struct({ id: Schema.String }),
      model: Schema.Null,
      message: Schema.Never,
      reads: {
        lane: {
          provider: Lane,
          report: (_model, props) => `card:${props.id}`,
        },
      },
      children: ({ props }) => ({
        grand: Component.child(Grand, { props: { id: props.id } }),
      }),
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.div.attr("data-card", h.reads.lane).children(h.props.id),
    });
    const Board = Html.component({
      name: "Board",
      props: Schema.Struct({ showCard: Schema.Boolean }),
      model: Schema.Null,
      message: Schema.Never,
      children: () => ({
        card: Component.child(Card, { props: { id: "c1" } }),
      }),
    }).make({
      init: () => null,
      update: {},
      view: (h) => h.div.children(h.props.showCard ? h.children.card() : null),
    });
    const App = Html.component({
      name: "App",
      props: Schema.Struct({ showCard: Schema.Boolean }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        Lane(h, {
          props: { name: "A" },
          view: (p) =>
            h.div
              .attr("data-collected", [...p.collected].sort().join(","))
              .children(Board(h, { props: h.props })),
        }),
    });

    const host = globalThis.document.createElement("div");
    globalThis.document.body.append(host);
    const scope = Scope.makeUnsafe();
    const mounted = Effect.runSync(
      BrowserHost.mountEffect(App, { showCard: true }, host, {
        head: false,
      }).pipe(
        Effect.provideService(AtomRegistry.AtomRegistry, reg),
        Scope.provide(scope),
      ),
    );
    await flush();
    const collected = () =>
      host.querySelector("[data-collected]")?.getAttribute("data-collected");
    assert.equal(collected(), "card:c1,grand:c1");

    // Unplacing Card hides both Card and its unplaced bound Grand from collection.
    mounted.setProps({ showCard: false });
    await flush();
    assert.equal(collected(), "");

    // Re-placing Card restores both Card and Grand to collection.
    mounted.setProps({ showCard: true });
    await flush();
    assert.equal(collected(), "card:c1,grand:c1");

    Effect.runSync(Scope.close(scope, Exit.void));
    host.remove();
  });

  test("a formula a component draws is MathML, and the HTML in its text is HTML", async () => {
    const { AtomRegistry, BrowserHost, Effect, Exit, Html, Schema, Scope } = ui;
    const MathView = Html.component({
      name: "MathView",
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h
          .el("math")
          .children(
            h.el("mfrac").children(h.el("mi").children("x"), h.el("mn").children("2")),
            h
              .el("mtext")
              .children(
                h.el("span").children("hi"),
                h.el("svg").children(h.el("path")),
              ),
          ),
    });
    const host = globalThis.document.createElement("div");
    const scope = Scope.makeUnsafe();
    Effect.runSync(
      BrowserHost.mountEffect(MathView, undefined, host, { head: false }).pipe(
        Effect.provideService(AtomRegistry.AtomRegistry, AtomRegistry.make()),
        Scope.provide(scope),
      ),
    );
    const MATHML = "http://www.w3.org/1998/Math/MathML";
    const SVG = "http://www.w3.org/2000/svg";
    assert.deepEqual(
      [...host.querySelectorAll("*")].map((el) => [el.localName, el.namespaceURI]),
      [
        ["math", MATHML],
        ["mfrac", MATHML],
        ["mi", MATHML],
        ["mn", MATHML],
        ["mtext", MATHML],
        ["span", "http://www.w3.org/1999/xhtml"],
        ["svg", SVG],
        ["path", SVG],
      ],
    );
    Effect.runSync(Scope.close(scope, Exit.void));
  });
});
