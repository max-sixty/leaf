import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { build } from "esbuild";
import { adapt, seam } from "../vendor.mjs";
import { buildOutputs, checkOutputs, compilerPaths } from "./build.mjs";
import { bundledPackages, checkModule } from "./shipped.mjs";

const outputs = await buildOutputs();
const root = fileURLToPath(new URL("../../", import.meta.url));
const vendor = "browser/vendor";
const read = (name) => outputs.get(`${vendor}/${name}`).toString();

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
  assert.ok(read("effect-ui.LICENSES.txt").includes("===== effect "));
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
  const module = path.join(scratch, vendor, "effect-ui.js");
  const stale = Buffer.from("export const stale = true;\n");
  await writeFile(module, stale);
  await assert.rejects(
    checkOutputs(outputs, scratch),
    /Stale browser output.*\n.*effect-ui\.js/s,
  );
  assert.deepEqual(await readFile(module), stale);
  await rm(module);
  await assert.rejects(checkOutputs(outputs, scratch), /effect-ui\.js/);
  await writeFile(module, outputs.get(`${vendor}/effect-ui.js`));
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

describe("effect-ui bundle adaptations", () => {
  const MATHML = "http://www.w3.org/1998/Math/MathML";
  const SVG = "http://www.w3.org/2000/svg";
  const HTML_NS = "http://www.w3.org/1999/xhtml";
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

  test("an atom rebuilds only once every atom it reads is current, in and out of Atom.batch", () => {
    const { Atom, AtomRegistry } = ui;
    for (const batched of [false, true]) {
      const registry = AtomRegistry.make();
      const source = Atom.make(1).pipe(Atom.keepAlive);
      const middle = Atom.make((get) => get(source));
      const far = Atom.make((get) => get(middle));
      const seen = [];
      const both = Atom.make((get) => {
        const pair = [get(source), get(far)];
        seen.push(pair);
        return pair;
      });
      // Mounted first, so the write reaches it before the chain.
      registry.mount(both);
      seen.length = 0;
      if (batched) Atom.batch(() => registry.set(source, 2));
      else registry.set(source, 2);
      assert.deepEqual(seen, [[2, 2]]);
    }

    // A read inside the batch, two atoms below its write, sees the write.
    for (const observed of [false, true]) {
      const registry = AtomRegistry.make();
      const source = Atom.make(1).pipe(Atom.keepAlive);
      const middle = Atom.make((get) => get(source) * 10);
      const far = Atom.make((get) => get(middle) + 1);
      if (observed) registry.mount(far);
      else registry.get(far);
      let inside;
      Atom.batch(() => {
        registry.set(source, 2);
        inside = registry.get(far);
      });
      assert.equal(inside, 21);
    }
  });

  test("sharedRun binds replacement owner at the same path and retires dirty slotted children", async () => {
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
    const RootMsg = UiSchema.TaggedEnum({ Ping: { v: Schema.Number } });
    const ChildMsg = UiSchema.TaggedEnum({ Fire: { v: Schema.Number } });
    const RootOwner = Html.component({
      name: "RootOwner",
      model: Schema.Struct({ got: Schema.Number }),
      message: RootMsg,
      shares: {
        value: ({ model }) => model.got,
        schema: Schema.Number,
        receives: ["Ping"],
      },
    }).make({
      init: () => ({ got: 0 }),
      update: { Ping: ($, { v }) => $.evolve({ got: v }) },
      parts: () => ({}),
    });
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
    const Sender = Html.component({
      name: "Sender",
      props: Schema.Struct({ id: Schema.String }),
      model: Schema.Null,
      message: ChildMsg,
      reads: { root: { owner: RootOwner } },
    }).make({
      init: () => null,
      update: { Fire: ($, { v }) => $.send(RootOwner, RootMsg.Ping({ v })) },
      view: (h) =>
        h.button
          .attr("id", h.props.id)
          .on("click", ChildMsg.Fire({ v: h.reads.root + 1 }))
          .children(String(h.reads.root)),
    });
    // Replacing the enclosing element keeps the same owner key and path so create()
    // runs before release(): the replacement Sender must bind to the new owner (0).
    const App = Html.component({
      name: "App",
      props: Schema.Struct({ wrap: Schema.Boolean }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) => {
        const inner = RootOwner(h, {
          key: "same",
          view: () =>
            SlotBox(h, {
              slots: { body: Sender(h, { props: { id: "send-btn" } }) },
            }),
        });
        return h.props.wrap ? h.section.children(inner) : h.div.children(inner);
      },
    });
    const host = globalThis.document.createElement("div");
    globalThis.document.body.append(host);
    const scope = Scope.makeUnsafe();
    const mounted = Effect.runSync(
      BrowserHost.mountEffect(App, { wrap: false }, host, { head: false }).pipe(
        Effect.provideService(AtomRegistry.AtomRegistry, reg),
        Scope.provide(scope),
      ),
    );
    const sendBtn = () => /** @type {HTMLElement} */ (host.querySelector("#send-btn"));
    sendBtn().click();
    await flush();
    assert.equal(sendBtn().textContent, "1");
    mounted.setProps({ wrap: true });
    await flush();
    assert.equal(
      sendBtn().textContent,
      "0",
      "replacement child must bind to new owner at same path, not retired instance",
    );
    sendBtn().click();
    await flush();
    assert.equal(sendBtn().textContent, "1");
    Effect.runSync(Scope.close(scope, Exit.void));
    host.remove();

    // Dirty ancestor above a slotted child renders and retires it before click runs.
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
          owner: Lane,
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
          owner: Lane,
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

  test("dom creates MathML namespaces with HTML5 integration points and skips redundant attribute writes", async () => {
    const { AtomRegistry, BrowserHost, Effect, Exit, Html, Schema, Scope } = ui;
    const reg = AtomRegistry.make();
    const MathView = Html.component({
      name: "MathView",
      props: Schema.Struct({
        openAttr: Schema.Boolean,
        styleText: Schema.String,
      }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        h.div.children(
          h
            .el("math")
            .attr("id", "m1")
            .children(
              h.el("mi").attr("id", "mi1").children("x"),
              h
                .el("mtext")
                .attr("id", "mt1")
                .children(h.el("span").attr("id", "sp1").children("hi")),
              h
                .el("mi")
                .attr("id", "mi2")
                .children(h.el("mglyph").attr("id", "mg1").attr("alt", "g")),
              h
                .el("mtext")
                .attr("id", "mt2")
                .children(
                  h
                    .el("svg")
                    .attr("id", "sv1")
                    .children(h.el("circle").attr("id", "ci1")),
                ),
              h.el("semantics").children(
                h
                  .el("annotation-xml")
                  .attr("id", "ax1")
                  .attr("encoding", "text/html")
                  .children(h.el("p").attr("id", "p1").children("html")),
                h
                  .el("annotation-xml")
                  .attr("id", "ax2")
                  .attr("encoding", "application/mathml+xml")
                  .children(h.el("mi").attr("id", "mi3").children("y")),
                h
                  .el("annotation-xml")
                  .attr("id", "ax3")
                  .attr("encoding", "application/xml")
                  .children(
                    h
                      .el("svg")
                      .attr("id", "sv3")
                      .children(h.el("circle").attr("id", "ci3")),
                  ),
                h
                  .el("annotation-xml")
                  .attr("id", "ax4")
                  .children(
                    h
                      .el("svg")
                      .attr("id", "sv4")
                      .children(h.el("circle").attr("id", "ci4")),
                  ),
              ),
              h
                .el("csymbol")
                .attr("id", "cs1")
                .attr("definitionURL", "https://example.com")
                .children("f"),
            ),
          h
            .el("svg")
            .attr("id", "sv2")
            .children(
              h
                .el("foreignObject")
                .attr("id", "foreign1")
                .children(
                  h
                    .el("math")
                    .attr("id", "m2")
                    .children(h.el("mn").attr("id", "mn1").children("2")),
                ),
            ),
          h
            .el("details")
            .attr("id", "d1")
            .attr("open", h.props.openAttr ? "" : undefined)
            .children(h.el("summary").children("More")),
          h.div.attr("id", "s1").attr("style", h.props.styleText).children("styled"),
        ),
    });
    const host = globalThis.document.createElement("div");
    globalThis.document.body.append(host);
    const scope = Scope.makeUnsafe();
    const mounted = Effect.runSync(
      BrowserHost.mountEffect(
        MathView,
        { openAttr: false, styleText: "color: blue" },
        host,
        { head: false },
      ).pipe(
        Effect.provideService(AtomRegistry.AtomRegistry, reg),
        Scope.provide(scope),
      ),
    );
    const ns = (id) => host.querySelector("#" + id)?.namespaceURI;
    assert.equal(ns("m1"), MATHML);
    assert.equal(ns("mi1"), MATHML);
    assert.equal(ns("sp1"), HTML_NS);
    assert.equal(ns("mg1"), MATHML);
    assert.equal(ns("sv1"), SVG);
    assert.equal(ns("ci1"), SVG);
    assert.equal(ns("p1"), HTML_NS);
    assert.equal(ns("mi3"), MATHML);
    assert.equal(ns("sv3"), SVG);
    assert.equal(ns("ci3"), SVG);
    assert.equal(ns("sv4"), SVG);
    assert.equal(ns("ci4"), SVG);
    assert.equal(ns("m2"), MATHML);
    assert.equal(ns("mn1"), MATHML);
    const cs = host.querySelector("#cs1");
    assert.ok(
      [...cs.attributes].some(
        (a) => a.name === "definitionURL" && a.value === "https://example.com",
      ),
      "MathML definitionURL case must be preserved",
    );

    // Live DOM already holding target open / absent open / style skips DOM writes.
    const d1 = host.querySelector("#d1");
    d1.setAttribute("open", "");
    let redundantSets = 0;
    const origSet = d1.setAttribute.bind(d1);
    d1.setAttribute = (name, value) => {
      if (name === "open") redundantSets++;
      return origSet(name, value);
    };
    mounted.setProps({ openAttr: true, styleText: "color: blue" });
    await flush();
    assert.equal(redundantSets, 0, "setAttr must skip redundant setAttribute");

    d1.removeAttribute("open");
    let redundantRemoves = 0;
    const origRemove = d1.removeAttribute.bind(d1);
    d1.removeAttribute = (name) => {
      if (name === "open") redundantRemoves++;
      return origRemove(name);
    };
    mounted.setProps({ openAttr: false, styleText: "color: blue" });
    await flush();
    assert.equal(redundantRemoves, 0, "setAttr must skip redundant removeAttribute");

    const s1 = /** @type {HTMLElement} */ (host.querySelector("#s1"));
    s1.setAttribute("style", "color: red");
    let styleWrites = 0;
    const origStyleSet = s1.setAttribute.bind(s1);
    s1.setAttribute = (name, value) => {
      if (name === "style") styleWrites++;
      return origStyleSet(name, value);
    };
    const origSetProp = s1.style.setProperty.bind(s1.style);
    s1.style.setProperty = (...args) => {
      styleWrites++;
      return origSetProp(...args);
    };
    mounted.setProps({ openAttr: false, styleText: "color: red" });
    await flush();
    assert.equal(styleWrites, 0, "setAttr must skip redundant style attribute writes");

    Effect.runSync(Scope.close(scope, Exit.void));
    host.remove();
  });
});
