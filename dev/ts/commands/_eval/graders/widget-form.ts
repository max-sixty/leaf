/**
 * Grade the widgets a short authoring case asked for by how their package defines them.
 *
 * The assertion's `config` names the tags the case asked for: `drawing`, widgets that
 * draw, and `drawless`, widgets that draw nothing. It reads the saved page's markup, each
 * local package's declarations, and the syntax tree of each module in a `widgets/`
 * folder, so spacing, comments and the name a module imports under don't change a grade.
 *
 * Every named tag must be declared by a local package and placed on the page. A drawing
 * widget passes where its package's module for it calls `defineWidget` from
 * `/runtime/effect-widget.js` with the tag, and no module calls `customElements.define`
 * with it; a drawless one passes where its package has no module for it and no module
 * defines it either way.
 */
import fs from "node:fs";
import path from "node:path";
import { type Expression, parseSync, Visitor } from "oxc-parser";
import {
  filesUnder,
  type Grade,
  grade,
  type GraderContext,
  localPackages,
  savedDocument,
  savedPageDir,
} from "./saved-page.ts";

const ADAPTER = "/runtime/effect-widget.js";

/** `[object, property]` of a plain member access. */
const member = (node: Expression): readonly [Expression, string] | null =>
  node.type === "MemberExpression" &&
  !node.computed &&
  node.property.type === "Identifier"
    ? [node.object, node.property.name]
    : null;

const isCustomElements = (node: Expression): boolean =>
  (node.type === "Identifier" && node.name === "customElements") ||
  member(node)?.[1] === "customElements";

/** The tags a module defines: `component` by the adapter's `defineWidget`, however the
 *  module imports it, and `plain` by `customElements.define`, on whatever object. */
const definitions = (file: string) => {
  const { program, module } = parseSync(file, fs.readFileSync(file, "utf8"), {
    sourceType: "module",
  });
  const direct = new Set<string>();
  const namespaces = new Set<string>();
  for (const { moduleRequest, entries } of module.staticImports) {
    if (moduleRequest.value !== ADAPTER) continue;
    for (const { importName, localName } of entries) {
      if (importName.kind === "NamespaceObject") namespaces.add(localName.value);
      else if (importName.name === "defineWidget") direct.add(localName.value);
    }
  }
  const component = new Set<string>();
  const plain = new Set<string>();
  new Visitor({
    CallExpression({ callee, arguments: [tag] }) {
      if (tag?.type !== "Literal" || typeof tag.value !== "string") return;
      if (callee.type === "Identifier") {
        if (direct.has(callee.name)) component.add(tag.value);
        return;
      }
      const [object, name] = member(callee) ?? [];
      if (object === undefined) return;
      if (name === "defineWidget") {
        if (object.type === "Identifier" && namespaces.has(object.name)) {
          component.add(tag.value);
        }
      } else if (name === "define" && isCustomElements(object)) {
        plain.add(tag.value);
      }
    },
  }).visit(program);
  return { component, plain };
};

const tagsIn = (config: GraderContext["config"], key: string): ReadonlyArray<string> =>
  (config?.[key] ?? []) as ReadonlyArray<string>;

export default async (_output: string, context: GraderContext): Promise<Grade> => {
  const page = savedPageDir(context);
  const packages = await localPackages(page);
  const placed = new Set(savedDocument(page).lfElements.map(({ tag }) => tag));
  const own = path.join(page, "page");
  const modules = new Map(
    [...new Set([own, ...packages.map(({ root }) => root)])].flatMap((home) => {
      const widgets = path.join(home, "widgets");
      return filesUnder(widgets, ".js")
        .filter((rel) => !rel.includes(path.sep))
        .map((rel) => path.join(widgets, rel))
        .map((file) => [file, definitions(file)] as const);
    }),
  );
  const packageModules = (tag: string) =>
    packages
      .filter(({ declarations }) => Object.hasOwn(declarations, tag))
      .map(({ root }) => path.join(root, "widgets", `${tag}.js`))
      .filter((file) => modules.has(file));

  const drawing = tagsIn(context.config, "drawing");
  const drawless = tagsIn(context.config, "drawless");
  const problems: Array<string> = [];
  for (const tag of [...drawing, ...drawless]) {
    if (!packages.some(({ declarations }) => Object.hasOwn(declarations, tag))) {
      problems.push(`no package declares <${tag}>`);
    }
    if (!placed.has(tag)) problems.push(`the page places no <${tag}>`);
  }
  for (const tag of drawing) {
    // A page's own module for a tag wins over its package's.
    if (modules.has(path.join(own, "widgets", `${tag}.js`))) {
      problems.push(`the page's own module, not its package's, defines <${tag}>`);
    } else if (
      !packageModules(tag).some((file) => modules.get(file)!.component.has(tag))
    ) {
      problems.push(`no package module for <${tag}> defines it with defineWidget`);
    }
    for (const [file, { plain }] of modules) {
      if (plain.has(tag)) {
        problems.push(
          `${path.relative(page, file)} defines <${tag}> with customElements.define`,
        );
      }
    }
  }
  for (const tag of drawless) {
    if (packageModules(tag).length > 0) {
      problems.push(`a package has a module for <${tag}>, which draws nothing`);
    }
    for (const [file, { component, plain }] of modules) {
      if (component.has(tag) || plain.has(tag)) {
        problems.push(
          `${path.relative(page, file)} defines <${tag}>, which draws nothing`,
        );
      }
    }
  }
  return grade(
    "widget_form",
    problems.length === 0,
    problems.join("; ") || "each widget is written the one way",
    {
      placed: [...placed].sort(),
      packages: Object.fromEntries(
        packages.map(({ root, declarations }) => [
          path.relative(page, root),
          Object.keys(declarations).sort(),
        ]),
      ),
      problems,
    },
  );
};
