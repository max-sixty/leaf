/* Bun module resolver for `tests/runtime/`: routes `/runtime/`, `/vendor/`, `/widgets/`,
   relative `.js`/`.ts` specifiers, Effect UI adaptations (`build/vendor.mjs`), test
   widgets (`testWidgets`), and `node:assert/strict` (`assert.mjs`) without loading
   happy-dom. `dom.mjs` imports this before installing the DOM globals; pure, Story,
   HtmlScene, and HtmlPlay tests can preload this file directly. */
import { dirname, resolve } from "node:path";
import { file, plugin } from "bun";
import { mock } from "bun:test";
import { applyEdits, effectUiAdaptations } from "../../build/vendor.mjs";
import { served, typescriptSource } from "../served-paths.mjs";
import assert from "./assert.mjs";

// The bundle a page serves, however a module spells its path, and what a test loads
// in its place.
const BUNDLE = served("/vendor/effect-ui.js");
const EFFECT_UI = resolve(import.meta.dir, "../../build/entries/effect-ui/entry.mjs");

// `/widgets/<tag>.js` as a test registered it (test-widgets.mjs), by tag. Bun keeps a
// module by its path, so each registration has a path of its own.
export const testWidgets = new Map();

// The file a specifier written in a test, the runtime or a package names, its `.ts`
// source where it has one.
function sourceOf(specifier, parent) {
  const target =
    served(specifier, parent) ??
    // A new `.ts` module works even before its `.js` is compiled.
    (specifier.endsWith(".js")
      ? served(`${specifier.slice(0, -3)}.ts`, parent)
      : undefined) ??
    (specifier.startsWith(".") ? resolve(dirname(parent), specifier) : undefined);
  return target === BUNDLE ? EFFECT_UI : target && typescriptSource(target);
}

// A test's comparisons go through `assert.mjs`, which writes a node as its opening tag. A
// plugin is never asked for one of Bun's own modules.
mock.module("node:assert/strict", () => ({ default: assert, ...assert }));

plugin({
  name: "leaf-served-page",
  setup(build) {
    build.onResolve(
      { filter: /^(?:\/(?:runtime|vendor|widgets)|\.\.?)\// },
      (asked) => {
        if (asked.importer.includes("/node_modules/")) return;
        const [specifier, query] = asked.path.split("?");
        const tag = /^\/widgets\/([a-z0-9-]+)\.js$/.exec(specifier)?.[1];
        const registered = testWidgets.get(tag);
        if (registered)
          return {
            path: `${tag}/${registered.registration}`,
            namespace: "test-widget",
          };
        const path = sourceOf(specifier, asked.importer);
        return path && { path: query ? `${path}?${query}` : path };
      },
    );
    build.onLoad({ filter: /./, namespace: "test-widget" }, ({ path }) => {
      const tag = path.split("/")[0];
      const { source, component } = testWidgets.get(tag);
      return source === undefined
        ? { loader: "object", exports: { default: component } }
        : { loader: "js", contents: source };
    });
    for (const edit of effectUiAdaptations())
      build.onLoad({ filter: edit.file }, async ({ path }) => ({
        loader: "js",
        contents: applyEdits(await file(path).text(), edit),
      }));
  },
});
