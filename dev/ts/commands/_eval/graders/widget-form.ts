/**
 * Grade the widgets a short authoring case asked for by how their package defines them.
 *
 * The assertion's `config` names the tags the case asked for: `drawing`, widgets that
 * draw, and `drawless`, widgets that draw nothing. It reads the saved page's markup, each
 * local package's declarations, and the syntax tree of each module in a `widgets/`
 * folder, so spacing and comments don't change a grade.
 *
 * Every named tag must be declared by a local package and placed on the page. A drawing
 * widget passes where its package's `widgets/<tag>.{js,ts}` module has a `default` export
 * and no module calls `customElements.define` with the tag; a drawless one passes where
 * its package has no module for it and no module defines it with `customElements.define`.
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

/** What a widget module defines: whether it has a `default` export (for its filename's
 *  tag) and any tags it defines via `customElements.define`, on whatever object. */
const definitions = (file: string) => {
  const { program, module } = parseSync(file, fs.readFileSync(file, "utf8"), {
    sourceType: "module",
  });
  const hasDefault = module.staticExports.some((exp) =>
    exp.entries.some(
      (entry) =>
        entry.exportName.kind === "Default" || entry.exportName.name === "default",
    ),
  );
  const plain = new Set<string>();
  new Visitor({
    CallExpression({ callee, arguments: [tag] }) {
      if (tag?.type !== "Literal" || typeof tag.value !== "string") return;
      const [object, name] = member(callee) ?? [];
      if (object !== undefined && name === "define" && isCustomElements(object)) {
        plain.add(tag.value);
      }
    },
  }).visit(program);
  return { hasDefault, plain };
};

const tagsIn = (config: GraderContext["config"], key: string): ReadonlyArray<string> =>
  (config?.[key] ?? []) as ReadonlyArray<string>;

const widgetFiles = (widgets: string) =>
  [...filesUnder(widgets, ".js"), ...filesUnder(widgets, ".ts")]
    .filter((rel) => !rel.includes(path.sep))
    .map((rel) => path.join(widgets, rel));

const modulePathsFor = (root: string, tag: string) => [
  path.join(root, "widgets", `${tag}.js`),
  path.join(root, "widgets", `${tag}.ts`),
];

export default async (_output: string, context: GraderContext): Promise<Grade> => {
  const page = savedPageDir(context);
  const packages = await localPackages(page);
  const placed = new Set(savedDocument(page).lfElements.map(({ tag }) => tag));
  const own = path.join(page, "page");
  const modules = new Map(
    [...new Set([own, ...packages.map(({ root }) => root)])].flatMap((home) =>
      widgetFiles(path.join(home, "widgets")).map(
        (file) => [file, definitions(file)] as const,
      ),
    ),
  );
  const packageModules = (tag: string) =>
    packages
      .filter(({ declarations }) => Object.hasOwn(declarations, tag))
      .flatMap(({ root }) => modulePathsFor(root, tag))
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
    if (modulePathsFor(own, tag).some((file) => modules.has(file))) {
      problems.push(`the page's own module, not its package's, defines <${tag}>`);
    } else if (!packageModules(tag).some((file) => modules.get(file)!.hasDefault)) {
      problems.push(`no package module for <${tag}> exports a default component`);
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
    for (const [file, { plain }] of modules) {
      if (plain.has(tag)) {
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
