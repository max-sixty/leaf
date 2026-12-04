/* Every export of widget-api.js, effect-widget.js, and threads.js is a supported
   package capability. This one-way stale-doc check ensures that helpers and imports
   named in the authoring references actually exist as exports, without forcing every
   export into a markdown index. The module loader, exercised by browser tests, owns
   whether a package's imports actually exist.

   The library of shared web code (browser/runtime/lib/) is not part of that surface:
   each module documents itself, and the references name only its directory. The check
   here holds the list that admits a package's import of a library module to the
   directory. */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "acorn";
import { compile } from "../../build/typescript.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILL = join(ROOT, "skills/leaf");
const API = "/runtime/widget-api.js";
const EFFECT_WIDGET_API = "/runtime/effect-widget.js";
const THREADS_API = "/runtime/threads.js";

const read = (path) => readFileSync(path, "utf8");
// Read a runtime module's JavaScript from its `.ts` source when one exists, so
// `test:runtime` sees edits before `build/typescript.mjs` writes sibling `.js` files.
const readModule = (path) => {
  const source = path.endsWith(".js") ? `${path.slice(0, -3)}.ts` : path;
  if (source.endsWith(".ts") && existsSync(source))
    return compile(read(source), relative(ROOT, source).replaceAll("\\", "/"));
  return read(path);
};
const parseModule = (code, onComment) =>
  parse(code, { ecmaVersion: "latest", sourceType: "module", onComment });
const scripts = (dir) => {
  const seen = new Set();
  for (const name of readdirSync(dir, { recursive: true })) {
    if (name.split("/").includes("vendor") || name.endsWith(".d.ts")) continue;
    if (name.endsWith(".js") || name.endsWith(".ts"))
      seen.add(join(dir, name.replace(/\.ts$/, ".js")));
  }
  return [...seen].sort();
};

// A public runtime module's exports, any `export *` re-exports included.
function surface(module = "widget-api.js") {
  const program = parseModule(readModule(join(ROOT, "browser/runtime", module)));
  const exports = new Set();
  for (const node of program.body) {
    if (node.type === "ExportAllDeclaration")
      for (const name of surface(node.source.value.replace(/^\.\//, "")))
        exports.add(name);
    if (node.type !== "ExportNamedDeclaration") continue;
    for (const spec of node.specifiers) exports.add(spec.exported.name);
    const declared = node.declaration;
    if (declared?.id) exports.add(declared.id.name);
    for (const each of declared?.declarations ?? []) exports.add(each.id.name);
  }
  return exports;
}

const REFERENCES = join(SKILL, "references");

// A text's code: inline spans outside code blocks, and the code blocks.
function codeOf(text) {
  const blocks = text.match(/^```.*?^```/gms) ?? [];
  const prose = blocks.reduce((rest, block) => rest.replace(block, ""), text);
  const spans = (prose.match(/`[^`]+`/g) ?? []).map((span) =>
    span.slice(1, -1).replace(/\s+/g, " "),
  );
  return { blocks, spans, code: [...spans, ...blocks].join("\n") };
}

function referenceCode() {
  const refNames = readdirSync(REFERENCES)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const allDocsText = [
    read(join(SKILL, "SKILL.md")),
    ...refNames.map((name) => read(join(REFERENCES, name))),
  ].join("\n");
  const allBlocks = codeOf(allDocsText).blocks;
  const importedFrom = (modulePath) =>
    new Set(
      allBlocks.flatMap((block) =>
        [...block.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)]
          .filter((found) => found[2] === modulePath)
          .flatMap((found) => found[1].split(",").map((name) => name.trim()))
          .filter(Boolean),
      ),
    );
  const imported = importedFrom(API);
  const importedEffectWidget = importedFrom(EFFECT_WIDGET_API);
  const importedThreads = importedFrom(THREADS_API);

  const moduleRefText = refNames
    .filter((name) => /^(?:module-.*|extending-leaf)\.md$/.test(name))
    .map((name) => read(join(REFERENCES, name)))
    .join("\n");
  const { spans, code } = codeOf(moduleRefText);
  // Names the reference's own code gives as an object's key or shorthand, or defines
  // as a method in an example: an option or hook a widget supplies. A method's head
  // stands on one line, so a span that calls a helper does not read as a method
  // definition because the next span opens a brace.
  const members = new Set(
    [
      ...code.matchAll(/([A-Za-z_$][\w$]*)\s*:/g),
      ...code.matchAll(/^[ \t]*([A-Za-z_$][\w$]*)\([^)\n]*\)[ \t]*\{/gm),
      ...[...code.matchAll(/\{([^{}]*)\}/g)].flatMap((found) =>
        found[1].split(",").map((part) => part.trim().match(/^([A-Za-z_$][\w$]*)$/)),
      ),
    ]
      .filter(Boolean)
      .map((found) => found[1]),
  );
  return { spans, code, imported, importedEffectWidget, importedThreads, members };
}

// The names runtime modules export, and every name the runtime reads or defines as a
// member, method, object key or parameter.
function runtimeNames() {
  const exports = new Set();
  const members = new Set();
  const walk = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "MemberExpression" && !node.computed)
      members.add(node.property.name);
    if (
      ["Property", "MethodDefinition", "PropertyDefinition"].includes(node.type) &&
      node.key.type === "Identifier"
    )
      members.add(node.key.name);
    if (/Function/.test(node.type))
      for (const param of node.params)
        if (param.type === "Identifier") members.add(param.name);
    for (const value of Object.values(node))
      for (const child of Array.isArray(value) ? value : [value]) walk(child);
  };
  for (const path of scripts(join(ROOT, "browser/runtime"))) {
    if (path.endsWith("/widget-api.js")) continue;
    const program = parseModule(readModule(path));
    for (const node of program.body) {
      if (node.type !== "ExportNamedDeclaration") continue;
      for (const spec of node.specifiers) exports.add(spec.exported.name);
      if (node.declaration?.id) exports.add(node.declaration.id.name);
      for (const each of node.declaration?.declarations ?? [])
        if (each.id.type === "Identifier") exports.add(each.id.name);
    }
    walk(program);
  }
  return { exports, members };
}

test("a page or package may import every module of the library", () => {
  const kernel = JSON.parse(read(join(ROOT, "browser/runtime/kernel-registry.json")));
  const library = "/runtime/lib/";
  assert.deepEqual(
    kernel["$public-modules"].paths
      .filter((path) => path.startsWith(library))
      .toSorted(),
    [
      ...new Set(
        readdirSync(join(ROOT, "browser/runtime/lib"))
          .filter(
            (name) =>
              (name.endsWith(".js") || name.endsWith(".ts")) && !name.endsWith(".d.ts"),
          )
          .map((name) => library + name.replace(/\.ts$/, ".js")),
      ),
    ].toSorted(),
    "`$public-modules` in kernel-registry.json lists exactly the modules of browser/runtime/lib/",
  );
});

test("every helper the module references call is exported", () => {
  const exported = surface();
  const effectWidgetExported = surface("effect-widget.js");
  const threadsExported = surface("threads.js");
  const allExported = new Set([
    ...exported,
    ...effectWidgetExported,
    ...threadsExported,
  ]);
  const reference = referenceCode();
  const runtime = runtimeNames();
  const called = new Set(
    reference.spans
      .map((span) => span.match(/^([A-Za-z_$][\w$]*)\((?!-)/)?.[1])
      .filter(Boolean),
  );
  // A name a runtime module exports is a helper, whatever else the runtime calls so.
  const member = (name) =>
    reference.members.has(name) ||
    (runtime.members.has(name) && !runtime.exports.has(name));
  assert.deepEqual(
    [...called].filter((name) => !allExported.has(name) && !member(name)),
    [],
    "the module references call these, and neither widget-api.js, effect-widget.js, nor threads.js exports them",
  );
  assert.deepEqual(
    [...reference.imported].filter((name) => !exported.has(name)),
    [],
    "the references' examples import these from widget-api.js, which does not export them",
  );
  assert.deepEqual(
    [...reference.importedEffectWidget].filter(
      (name) => !effectWidgetExported.has(name),
    ),
    [],
    "the references' examples import these from effect-widget.js, which does not export them",
  );
  assert.deepEqual(
    [...reference.importedThreads].filter((name) => !threadsExported.has(name)),
    [],
    "the references' examples import these from threads.js, which does not export them",
  );
});
