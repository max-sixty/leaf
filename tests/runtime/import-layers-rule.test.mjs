/* What `architecture/import-layers` refuses (eslint.config.mjs): a runtime module that
   names a module of a layer above its own, by an import or TypeScript type import, and
   a module that stands in no layer. */

import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { importLayersRule } from "../../.config/eslint.config.mjs";
import { ruleReports } from "./lint-rule.mjs";

const at = (name) =>
  fileURLToPath(new URL(`../../browser/runtime/${name}`, import.meta.url));

// How many times the rule reports on `code` in the runtime module `name`.
const reports = (code, name = "records/current-target.js") =>
  ruleReports(importLayersRule, code, { filename: at(name) }).length;

test("a module that names a layer above its own is refused, however it names it", () => {
  for (const code of [
    'import { mountPreviews } from "../annotations/previews.js";',
    'const preview = () => import("../annotations/previews.js");',
    'export { mountPreviews } from "../annotations/previews.js";',
    'export * from "../annotations/previews.js";',
    // The same module by the path a page serves it at, and by one that climbs out of the
    // runtime and back in.
    'import { mountPreviews } from "/runtime/annotations/previews.js";',
    'export { mountPreviews } from "../../runtime/annotations/previews.js";',
  ])
    assert.equal(reports(code), 1, code);
});

test("a module names its own layer, the layers below it and what stands outside them", () => {
  for (const code of [
    'import { threadList } from "./thread/state.js";',
    'import { focused } from "../dom/focus.js";',
    'import { setAttrIfChanged } from "../lib/dom-diff.js";',
    'import { focused } from "/runtime/dom/focus.js";',
    'import { Html } from "/vendor/effect-ui.js";',
    'import { probe } from "/probes/probe.js";',
    'import { parse } from "acorn";',
    'import kernel from "../state/kernel-registry.json" with { type: "json" };',
    // A comment names no module, whatever it says.
    "// Never import('../annotations/previews.js') here: the margin owns it.",
    '/* import("../annotations/previews.js") would load the overlay. */',
    // A specifier that doesn't parse names no module; the browser and the type check refuse it.
    'export * from "//[";',
    // A specifier the code computes is the loaders' (eslint.config.mjs, `ownerBoundary`).
    "const load = (path) => import(path);",
  ])
    assert.equal(reports(code), 0, code);
  // An entry point names any layer, and the bottom layer only itself.
  assert.equal(reports('import "./panel/panel.js";', "leaf.js"), 0);
  assert.equal(
    reports('import { inChrome } from "./ui-marks.js";', "base/voice.js"),
    0,
  );
  assert.equal(reports('import { x } from "../base/voice.js";', "lib/dom-diff.js"), 0);
  assert.equal(reports('import { x } from "../dom/focus.js";', "lib/dom-diff.js"), 1);
  // DOM owners > dom/keyboard/ > DOM primitives (including layer-stack.js).
  assert.equal(
    reports(
      'import { nativeLayers } from "../layer-stack.js";',
      "dom/keyboard/key-location.js",
    ),
    0,
  );
  assert.equal(
    reports(
      'import { geometry } from "../geometry.js";',
      "dom/keyboard/key-location.js",
    ),
    1,
  );
  assert.equal(
    reports(
      'import { keyLocation } from "./keyboard/key-location.js";',
      "dom/layer-stack.js",
    ),
    1,
  );
  assert.equal(
    reports('import { nativeLayers } from "./layer-stack.js";', "dom/geometry.js"),
    0,
  );
});

test("a module that stands in no layer is refused", () => {
  assert.equal(reports("export const x = 1;", "stray.js"), 1);
  assert.equal(reports('export * from "./annotations/previews.js";', "stray.mjs"), 1);
  assert.equal(reports("export const x = 1;", "leaf.js"), 0);
});

// ESLint itself, as the hook runs it over the repository's config.
const eslint = new ESLint({
  cwd: fileURLToPath(new URL("../..", import.meta.url)),
  overrideConfigFile: ".config/eslint.config.mjs",
});

test("ESLint lints every runtime module for its layer, .ts and .mjs among them", async () => {
  for (const file of [
    "browser/runtime/records/current-target.ts",
    "browser/runtime/stray.js",
    "browser/runtime/stray.mjs",
    "browser/runtime/leaf.ts",
  ]) {
    assert.equal(await eslint.isPathIgnored(file), false, file);
    const { rules } = await eslint.calculateConfigForFile(file);
    assert.equal(rules["architecture/import-layers"]?.[0], 2, file);
  }
  const [stray] = await eslint.lintText('export * from "./annotations/previews.js";', {
    filePath: "browser/runtime/stray.mjs",
  });
  assert.equal(
    stray.messages.filter(({ ruleId }) => ruleId === "architecture/import-layers")
      .length,
    1,
  );
  // Type-only imports and inline `import(...)` types in `.ts` sources obey the same
  // layer boundary, even though compilation strips them from the `.js` output.
  for (const code of [
    'import type { Target } from "../annotations/previews.js";\nexport type T = Target;',
    'export type { Target } from "../annotations/previews.js";',
    'export type T = import("../annotations/previews.js").Target;',
  ]) {
    const [result] = await eslint.lintText(code, {
      filePath: "browser/runtime/records/current-target.ts",
    });
    assert.equal(
      result.messages.filter(({ ruleId }) => ruleId === "architecture/import-layers")
        .length,
      1,
      code,
    );
  }
  // Browser and package TS modules must carry explicit `.js` (or `.json`) extensions on
  // relative imports, since browsers 404 extensionless specifiers.
  for (const filePath of [
    "browser/runtime/records/current-target.ts",
    "packages/default/widgets/lf-options.ts",
  ]) {
    const [missingExt] = await eslint.lintText('import { x } from "./other";', {
      filePath,
    });
    assert.equal(
      missingExt.messages.filter(
        ({ ruleId }) => ruleId === "architecture/browser-import-extension",
      ).length,
      1,
      filePath,
    );
  }
});

test("lib/ allows named re-exports from ../shared/*.js while refusing other re-exports", async () => {
  const syntaxErrors = async (code, filePath) => {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages.filter(({ ruleId }) => ruleId === "no-restricted-syntax");
  };

  for (const allowed of [
    'export { actionPress } from "../shared/controls.js";',
    'export type { PressButton } from "../shared/controls.js";',
  ]) {
    assert.deepEqual(
      await syntaxErrors(allowed, "browser/runtime/lib/controls.ts"),
      [],
      allowed,
    );
  }

  for (const [filePath, code] of [
    ["browser/runtime/lib/controls.ts", 'export * from "../shared/controls.js";'],
    ["browser/runtime/lib/controls.ts", 'export { plainPress } from "./keys.js";'],
    ["browser/runtime/shared/controls.ts", 'export { x } from "./other.js";'],
    [
      "browser/runtime/records/current-target.ts",
      'export { actionPress } from "../lib/controls.js";',
    ],
  ]) {
    assert.ok((await syntaxErrors(code, filePath)).length > 0, `${filePath}: ${code}`);
  }
});

test("a primitive imports only the library and other primitives", () => {
  const refused = 'import { snapshot } from "./snapshot.js";';
  assert.equal(reports(refused, "base/rendering.js"), 1);
  assert.equal(reports(refused, "base/voice.js"), 0, "base/voice.js is no primitive");
  assert.equal(reports('import { x } from "../state/clock.js";', "dom/focus.js"), 1);
  for (const code of [
    'import { rootState } from "../state/root-state.js";',
    'import { frames } from "../base/rendering.js";',
    'import { rank } from "../lib/rank.js";',
    'import { framePass } from "../shared/frame-pass.js";',
    'import { Atom } from "/vendor/effect-ui.js";',
  ])
    assert.equal(reports(code, "dom/focus.js"), 0, code);
  // A type adds no edge, however it is written.
  for (const [code, count] of [
    ['import type { Snapshot } from "../base/snapshot.js";', 0],
    ['export type { Snapshot } from "../base/snapshot.js";', 0],
    ['type S = import("../base/snapshot.js").Snapshot;', 0],
    ['export { snapshot } from "../base/snapshot.js";', 1],
    ['const load = () => import("../base/snapshot.js");', 1],
    // It still stays in its layer.
    ['type G = import("./geometry.js").Geometry;', 1],
  ])
    assert.equal(reports(code, "dom/focus.ts"), count, code);
});
