/**
 * Browser stylesheet, control-face, mark-prefix, delivery-marker, and keyboard
 * single-entry invariants across `browser/` and bundled `packages/`.
 */
import {
  type ComponentValue,
  isFunctionNode,
  isSimpleBlockNode,
  isTokenNode,
  isWhitespaceNode,
  parseListOfComponentValues,
} from "@csstools/css-parser-algorithms";
import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { pageDelivery } from "../serving/delivery";
import { pluginRoot, statIfExists } from "../storage/files";
import {
  type CssBlockItem,
  analyzeCss,
  parseCssBlockContents,
  parseStylesheet,
  serializeComponentValues,
} from "./css";
import { composeLayerFiles, expandCssSheet } from "./layer-sheets";
import { readLayerPackages } from "./layer";
import { isVendorPath } from "./urls";

const utf8Decoder = new TextDecoder();

const FACE_PROPERTIES: ReadonlySet<string> = new Set([
  "appearance",
  "background",
  "background-color",
  "border",
  "border-color",
  "border-radius",
  "border-width",
  "color",
  "cursor",
  "font",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "line-height",
  "opacity",
  "padding",
  "resize",
  "text-align",
  "text-transform",
]);

const HOLDS_RULES: ReadonlySet<string> = new Set([
  "media",
  "supports",
  "container",
  "scope",
  "layer",
]);

const CHROME_BLOCK = ":where(.lf-chrome)";

const PRESS_FACE_RE = new RegExp(
  "^(?:" +
    "color|fill|stroke|box-shadow|filter|background(?:-color|-image)?" +
    "|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?" +
    "(?:-(?:color|width|style|radius))?|border-(?:\\w+-){0,2}radius" +
    ")$",
);

const PACKAGE_STYLES = [
  "theme.css",
  "widget-shadow.css",
  "defaults.css",
  "overrides.css",
  "chrome.css",
] as const;

const parseCvs = (css: string): Array<ComponentValue> =>
  parseListOfComponentValues(
    tokenize({ css }).filter((token) => token[0] !== TokenType.Comment),
  );

const splitSelectors = (
  cvs: ReadonlyArray<ComponentValue>,
): Array<Array<ComponentValue>> => {
  const groups: Array<Array<ComponentValue>> = [[]];
  for (const cv of cvs) {
    if (isTokenNode(cv) && cv.value[0] === TokenType.Comma) {
      groups.push([]);
    } else {
      groups[groups.length - 1]!.push(cv);
    }
  }
  return groups;
};

const selectorCompounds = (cvs: ReadonlyArray<ComponentValue>): Array<string> => {
  const compounds: Array<string> = [];
  let current: Array<ComponentValue> = [];
  for (const cv of cvs) {
    const isCombinator =
      isWhitespaceNode(cv) ||
      (isTokenNode(cv) &&
        cv.value[0] === TokenType.Delim &&
        (cv.value[4].value === ">" ||
          cv.value[4].value === "+" ||
          cv.value[4].value === "~"));
    if (isCombinator) {
      if (current.length > 0) {
        compounds.push(serializeComponentValues(current));
        current = [];
      }
    } else {
      current.push(cv);
    }
  }
  if (current.length > 0) {
    compounds.push(serializeComponentValues(current));
  }
  return compounds;
};

const expandedSelectors = (
  prelude: ReadonlyArray<ComponentValue>,
  parents: ReadonlyArray<string>,
): Array<string> => {
  const written = splitSelectors(prelude)
    .map((each) => serializeComponentValues(each).trim().replace(/\s+/g, " "))
    .filter((sel) => sel.length > 0);
  if (parents.length === 0) return written;
  const alone =
    parents.length === 1 && selectorCompounds(parseCvs(parents[0]!)).length === 1;
  const outer = alone ? parents[0]! : `:is(${parents.join(", ")})`;
  return written.map((one) =>
    one.includes("&") ? one.replaceAll("&", outer) : `${outer} ${one}`,
  );
};

interface StyleRuleEntry {
  readonly conditions: ReadonlyArray<string>;
  readonly enclosing: ReadonlySet<string>;
  readonly selector: string;
  readonly declarations: ReadonlyArray<readonly [name: string, value: string]>;
}

const collectStyleRules = (css: string): Array<StyleRuleEntry> => {
  const found: Array<StyleRuleEntry> = [];
  const readDeclarations = (items: ReadonlyArray<CssBlockItem>) =>
    items
      .filter((item) => item.type === "declaration")
      .map(
        (item) =>
          [item.lowerName, serializeComponentValues(item.value).trim()] as const,
      );

  const visit = (
    items: ReadonlyArray<CssBlockItem>,
    conditions: ReadonlyArray<string>,
    enclosing: ReadonlySet<string>,
    parent: ReadonlyArray<string>,
  ) => {
    for (const rule of items) {
      if (rule.type === "at-rule") {
        if (!HOLDS_RULES.has(rule.lowerName) || rule.content === undefined) continue;
        const keyword = rule.lowerName;
        const query = serializeComponentValues(rule.prelude)
          .trim()
          .replace(/\s+/g, " ");
        const inner =
          keyword === "scope" ? conditions : [...conditions, `@${keyword} ${query}`];
        const nextEnclosing = new Set(enclosing);
        nextEnclosing.add(keyword);
        const children = parseCssBlockContents(rule.content);
        if (parent.length > 0) {
          const decls = readDeclarations(children);
          if (decls.length > 0) {
            for (const selector of parent) {
              found.push({
                conditions: inner,
                enclosing: nextEnclosing,
                selector,
                declarations: decls,
              });
            }
          }
        }
        visit(children, inner, nextEnclosing, parent);
        continue;
      }
      if (rule.type !== "qualified-rule") continue;
      const children = parseCssBlockContents(rule.content);
      if (serializeComponentValues(rule.prelude).trim() === CHROME_BLOCK) {
        const scoped = new Set(enclosing);
        scoped.add("scope");
        visit(children, conditions, scoped, parent);
        continue;
      }
      const selectors = expandedSelectors(rule.prelude, parent);
      const decls = readDeclarations(children);
      for (const selector of selectors) {
        found.push({ conditions, enclosing, selector, declarations: decls });
      }
      visit(children, conditions, enclosing, selectors);
    }
  };

  visit(parseStylesheet(css), [], new Set(), []);
  return found;
};

interface PressAlternative {
  readonly classes: ReadonlySet<string>;
  readonly byName: boolean;
  readonly tags: ReadonlySet<string>;
  readonly held: boolean;
}

const faceOverrides = (
  sheets: ReadonlyArray<{
    readonly name: string;
    readonly label: string;
    readonly css: string;
  }>,
  faces: ReadonlySet<string>,
  placed: ReadonlySet<string>,
  homes: ReadonlySet<string>,
): Array<{
  readonly name: string;
  readonly label: string;
  readonly selector: string;
  readonly reason: string;
}> => {
  const allTargets = new Set([...faces, ...placed]);

  const alternatives = (compound: string): Array<PressAlternative> => {
    const found = new Set<string>();
    const tags = new Set<string>();
    let named = false;
    const choices: Array<Array<PressAlternative>> = [];
    let previous: ComponentValue | undefined;
    for (const token of parseCvs(compound)) {
      if (isTokenNode(token) && token.value[0] === TokenType.Ident) {
        if (
          previous !== undefined &&
          isTokenNode(previous) &&
          previous.value[0] === TokenType.Delim &&
          previous.value[4].value === "."
        ) {
          found.add(token.value[4].value);
        } else if (previous === undefined || isWhitespaceNode(previous)) {
          tags.add(token.value[4].value.toLowerCase());
        }
      } else if (isTokenNode(token) && token.value[0] === TokenType.Hash) {
        named = true;
      } else if (
        isSimpleBlockNode(token) &&
        token.startToken[0] === TokenType.OpenSquare
      ) {
        const said = serializeComponentValues(token.value).trim();
        const attr =
          /^(class|id)\s*([~^$*|]?=)\s*["']?([^"'\]]*)["']?(\s+[is])?$/i.exec(said);
        if (attr !== null || /^(class|id)$/i.test(said)) named = true;
        if (attr !== null && attr[1]!.toLowerCase() === "class") {
          const op = attr[2]!;
          const value = attr[3]!;
          if (op === "=" || op === "~=") {
            for (const word of value.split(/\s+/).filter(Boolean)) found.add(word);
          } else {
            for (const name of allTargets) {
              if (
                (op === "*=" && name.includes(value)) ||
                ((op === "^=" || op === "|=") && name.startsWith(value)) ||
                (op === "$=" && name.endsWith(value))
              ) {
                found.add(name);
              }
            }
          }
        }
      } else if (
        isFunctionNode(token) &&
        (token.getName().toLowerCase() === "is" ||
          token.getName().toLowerCase() === "where")
      ) {
        const options: Array<PressAlternative> = [];
        for (const each of splitSelectors(token.value)) {
          const compounds = selectorCompounds(each);
          if (compounds.length === 0) continue;
          const held = compounds.length > 1;
          const last = compounds[compounds.length - 1]!;
          for (const alt of alternatives(last)) {
            options.push({ ...alt, held: held || alt.held });
          }
        }
        choices.push(options);
      }
      previous = token;
    }

    let read: Array<PressAlternative> = [
      { classes: found, byName: named, tags, held: false },
    ];
    for (const options of choices) {
      const next: Array<PressAlternative> = [];
      for (const a of read) {
        for (const b of options) {
          next.push({
            classes: new Set([...a.classes, ...b.classes]),
            byName: a.byName || b.byName,
            tags: new Set([...a.tags, ...b.tags]),
            held: a.held || b.held,
          });
        }
      }
      read = next;
    }
    return read;
  };

  const isDeclaredHolder = (compound: string): boolean => {
    const tokens = parseCvs(compound);
    return tokens.every((token, at) => {
      if (isSimpleBlockNode(token) && token.startToken[0] === TokenType.OpenSquare) {
        return !token.value.some(
          (inner) =>
            isTokenNode(inner) &&
            inner.value[0] === TokenType.Ident &&
            (inner.value[4].value.toLowerCase() === "class" ||
              inner.value[4].value.toLowerCase() === "id"),
        );
      }
      if (
        isTokenNode(token) &&
        (token.value[0] === TokenType.Colon ||
          (token.value[0] === TokenType.Delim && token.value[4].value === "*"))
      ) {
        return true;
      }
      if (isTokenNode(token) && token.value[0] === TokenType.Ident && at > 0) {
        const prev = tokens[at - 1]!;
        return isTokenNode(prev) && prev.value[0] === TokenType.Colon;
      }
      return false;
    });
  };

  const refused: Array<{
    readonly name: string;
    readonly label: string;
    readonly selector: string;
    readonly reason: string;
  }> = [];

  for (const sheet of sheets) {
    for (const { enclosing, selector, declarations } of collectStyleRules(sheet.css)) {
      const compounds = selectorCompounds(parseCvs(selector));
      if (compounds.length === 0) continue;
      const context = compounds.slice(0, -1);
      const subject = compounds[compounds.length - 1]!;
      const isGlyph =
        subject.includes("::") &&
        declarations.some(
          ([name, value]) =>
            (name === "mask" ||
              name === "mask-image" ||
              name === "-webkit-mask" ||
              name === "-webkit-mask-image") &&
            /url\(|gradient\(/.test(value),
        );
      const drawsFace = declarations.some(
        ([name, value]) =>
          PRESS_FACE_RE.test(name) &&
          !(isGlyph && value.toLowerCase() === "currentcolor"),
      );
      if (!drawsFace) continue;

      const pressed = alternatives(subject).filter((alt) => {
        const hitsTarget = [...alt.classes].some((cls) => allTargets.has(cls));
        if (!hitsTarget) return false;
        return (
          alt.tags.size === 0 ||
          [...alt.tags].some((tag) => tag === "button" || tag.includes("-"))
        );
      });
      if (pressed.length === 0) continue;

      const placedHit = new Set<string>();
      for (const alt of pressed) {
        for (const cls of alt.classes) {
          if (placed.has(cls)) placedHit.add(cls);
        }
      }
      const reasons: Array<string> = [
        ...(!homes.has(sheet.name) ? ["away from its role's rules"] : []),
        ...[...placedHit].sort().map((name) => `names ${name}`),
        ...(pressed.some((p) => p.byName) ? ["by a name of its own"] : []),
        ...(!context.every(isDeclaredHolder) ||
        pressed.some((p) => p.held) ||
        enclosing.has("scope")
          ? ["by where it stands"]
          : []),
      ];
      if (reasons.length > 0) {
        refused.push({
          name: sheet.name,
          label: sheet.label,
          selector,
          reason: reasons.join(", "),
        });
      }
    }
  }
  return refused;
};

const runJsFacts = Effect.fnUntraced(function* (
  command: "keydown" | "literals" | "dressings" | "marks",
  files: ReadonlyArray<string>,
) {
  const pathService = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* pluginRoot();
  return yield* spawner.string(
    ChildProcess.make(process.execPath, [
      pathService.join(root, "tests", "js_facts.mjs"),
      command,
      ...files,
    ]),
  );
});

const readBundledNonVendor = Effect.fnUntraced(function* (ext: "js" | "css") {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const found: Array<string> = [];
  for (const dir of ["browser", "packages"]) {
    const base = pathService.join(root, dir);
    const rels = (yield* fs.glob(`**/*.${ext}`, { root: base })).sort();
    for (const rel of rels) {
      if (isVendorPath(rel)) continue;
      const full = pathService.join(base, rel);
      if ((yield* statIfExists(full))?.type === "File") found.push(full);
    }
  }
  return found;
});

const readPageSideSheets = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const root = yield* pluginRoot();
  const browserDir = pathService.join(root, "browser");
  const packagesDir = pathService.join(root, "packages");
  const pkgNames = (yield* fs.readDirectoryEntries(packagesDir))
    .filter((entry) => entry.type === "Directory")
    .map((entry) => entry.name)
    .sort();

  const entries: Array<{ readonly where: string; readonly css: string }> = [];
  for (const rel of ["base.css", "shadow.css", "styles/markup.css"]) {
    entries.push({
      where: `browser/${rel}`,
      css: yield* expandCssSheet(browserDir, yield* fs.realPath(browserDir), rel),
    });
  }
  for (const styleName of PACKAGE_STYLES) {
    for (const pkgName of pkgNames) {
      const pkgDir = pathService.join(packagesDir, pkgName);
      if ((yield* statIfExists(pathService.join(pkgDir, styleName)))?.type !== "File") {
        continue;
      }
      entries.push({
        where: `${pkgName}/${styleName}`,
        css: yield* expandCssSheet(pkgDir, yield* fs.realPath(pkgDir), styleName),
      });
    }
  }
  return entries;
});

describe("source/runtime-styles (stylesheets, faces, marks, delivery markers, and keyboard)", () => {
  it.live(
    "every composed and runtime stylesheet parses, chrome restates no page-side rule or top-level face, and control defaults come first",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const browserDir = pathService.join(root, "browser");
        const canonicalBrowser = yield* fs.realPath(browserDir);
        const packagesDir = pathService.join(root, "packages");

        // 1. Every composed layer & runtime stylesheet parses non-empty with zero syntax errors.
        const pkgs = yield* readLayerPackages(
          { packages: ["diagram", "diff", "playground"] },
          root,
        );
        const composed = yield* composeLayerFiles(pkgs);
        const themeCss = utf8Decoder.decode(composed.get("/theme.css")!.data);
        const chromeRaw = yield* fs.readFileString(
          pathService.join(browserDir, "runtime", "chrome.css"),
        );
        const marksRaw = yield* fs.readFileString(
          pathService.join(browserDir, "runtime", "marks.css"),
        );
        for (const [name, css] of [
          ["theme.css", themeCss],
          ["chrome.css", chromeRaw],
          ["marks.css", marksRaw],
        ] as const) {
          assert.isNotEmpty(parseStylesheet(css), `${name} is empty`);
          assert.deepStrictEqual(analyzeCss(css, name).syntaxErrors, [], name);
        }

        // 2. Chrome private block restates no rule a page-side sheet already makes,
        //    and top-level chrome.css states no face property for a selector a page-side sheet dresses.
        const chromeWhole = yield* expandCssSheet(
          browserDir,
          canonicalBrowser,
          "runtime/chrome.css",
        );
        const chromeRules = collectStyleRules(chromeWhole);

        const scopedChrome = new Map<string, Array<string>>();
        const topChromeFaces = new Map<string, Set<string>>();
        for (const rule of chromeRules) {
          const declKey = JSON.stringify(rule.declarations);
          if (rule.enclosing.has("scope") && rule.declarations.length > 0) {
            const key = `${rule.conditions.join(" ")}|${rule.selector}`;
            const list = scopedChrome.get(key) ?? [];
            list.push(declKey);
            scopedChrome.set(key, list);
          }
          if (!rule.enclosing.has("scope") && !rule.enclosing.has("layer")) {
            for (const [prop] of rule.declarations) {
              if (!FACE_PROPERTIES.has(prop)) continue;
              const set = topChromeFaces.get(rule.selector) ?? new Set<string>();
              set.add(prop);
              topChromeFaces.set(rule.selector, set);
            }
          }
        }
        assert.isAbove(scopedChrome.size, 0, "no scoped rules read from chrome.css");
        assert.isAbove(
          topChromeFaces.size,
          0,
          "no top-level faces read from chrome.css",
        );

        const pageSide = yield* readPageSideSheets();
        const restated: Array<string> = [];
        const duplicateFaces: Array<string> = [];
        for (const { where, css } of pageSide) {
          const pageFaces = new Map<string, Set<string>>();
          for (const rule of collectStyleRules(css)) {
            if (rule.declarations.length > 0) {
              const key = `${rule.conditions.join(" ")}|${rule.selector}`;
              if (scopedChrome.get(key)?.includes(JSON.stringify(rule.declarations))) {
                restated.push(
                  `\`${[...rule.conditions, rule.selector].join(" ")}\` in chrome.css and ${where}`,
                );
              }
            }
            for (const [prop] of rule.declarations) {
              if (!FACE_PROPERTIES.has(prop)) continue;
              const set = pageFaces.get(rule.selector) ?? new Set<string>();
              set.add(prop);
              pageFaces.set(rule.selector, set);
            }
          }
          for (const [selector, props] of pageFaces) {
            const adopted = topChromeFaces.get(selector);
            if (adopted === undefined) continue;
            const both = [...props].filter((p) => adopted.has(p)).sort();
            if (both.length > 0) {
              duplicateFaces.push(
                `\`${selector}\` states ${JSON.stringify(both)} in chrome.css and ${where}`,
              );
            }
          }
        }
        assert.deepStrictEqual([...new Set(restated)].sort(), []);
        assert.deepStrictEqual(duplicateFaces, []);

        // 3. Injected control face is one default before component rules in both trees
        //    and in the bundled ui/reading themes, while markup.css and base.css stay unthemed.
        const controls = ["button", "input", "select", "textarea"] as const;
        const pageSelectors = [
          ...[...controls, "label"].map(
            (tag) => `:where(:root body ${tag}:not(.lf-chrome *))`,
          ),
          ':where(:root body input:not(.lf-chrome *, [type="checkbox"], [type="radio"]))',
          ":where(:root body select:not(.lf-chrome *))",
          ":where(:root body textarea:not(.lf-chrome *))",
        ];
        const unthemedSelectors = new Set<string>();
        for (const rel of ["styles/markup.css", "base.css"]) {
          const css = yield* expandCssSheet(browserDir, canonicalBrowser, rel);
          for (const rule of collectStyleRules(css)) {
            if (rule.declarations.some(([name]) => FACE_PROPERTIES.has(name))) {
              unthemedSelectors.add(rule.selector);
            }
          }
        }
        assert.deepStrictEqual(
          pageSelectors.filter((sel) => unthemedSelectors.has(sel)),
          [],
        );

        const pkgNames = (yield* fs.readDirectoryEntries(packagesDir))
          .filter((e) => e.type === "Directory")
          .map((e) => e.name)
          .sort();
        const partsOrder: Array<{ readonly owner: string; readonly css: string }> = [];
        for (const rel of [
          "styles/control-face.css",
          "styles/parts.css",
          "elements.css",
        ]) {
          if (
            (yield* statIfExists(pathService.join(browserDir, rel)))?.type === "File"
          ) {
            partsOrder.push({
              owner: `browser/${rel}`,
              css: yield* expandCssSheet(browserDir, canonicalBrowser, rel),
            });
          }
        }
        for (const pkgName of ["default", ...pkgNames.filter((n) => n !== "default")]) {
          const pkgDir = pathService.join(packagesDir, pkgName);
          const canonicalPkg = yield* fs.realPath(pkgDir);
          for (const name of ["widget-shadow.css", "defaults.css", "overrides.css"]) {
            if (
              (yield* statIfExists(pathService.join(pkgDir, name)))?.type === "File"
            ) {
              partsOrder.push({
                owner: `${pkgName}/${name}`,
                css: yield* expandCssSheet(pkgDir, canonicalPkg, name),
              });
            }
          }
        }

        const halves: Array<{
          readonly order: ReadonlyArray<{
            readonly owner: string;
            readonly css: string;
          }>;
          readonly owner: string;
          readonly selectors: ReadonlyArray<string>;
        }> = [
          {
            order: partsOrder,
            owner: "browser/styles/control-face.css",
            selectors: [
              ":where(:is(:root, :host) .lf-ui-face)",
              ":where(:is(:root, :host) .lf-btn)",
              ...controls.map((tag) => `:where(:host ${tag})`),
              ":where(.lf-ui-face)",
              ':where(:host input:not([type="checkbox"], [type="radio"]))',
              ":where(:host select)",
              ":where(:host textarea)",
            ],
          },
          ...(yield* Effect.forEach(["ui", "reading"] as const, (theme) =>
            Effect.gen(function* () {
              const pkgDir = pathService.join(packagesDir, theme);
              const css = yield* expandCssSheet(
                pkgDir,
                yield* fs.realPath(pkgDir),
                "theme.css",
              );
              return {
                order: [{ owner: `${theme}/theme.css`, css }],
                owner: `${theme}/theme.css`,
                selectors: pageSelectors,
              };
            }),
          )),
        ];

        for (const { order, owner, selectors } of halves) {
          const faces: Array<readonly [string, string]> = [];
          for (const entry of order) {
            for (const rule of collectStyleRules(entry.css)) {
              if (rule.declarations.some(([name]) => FACE_PROPERTIES.has(name))) {
                faces.push([entry.owner, rule.selector]);
              }
            }
          }
          assert.isNotEmpty(faces);
          const expected = selectors.map((sel) => [owner, sel] as const);
          assert.deepStrictEqual(faces.slice(0, expected.length), expected);
          const defaultSet = new Set([
            ".lf-ui-face",
            ":where(:root) .lf-ui-face",
            ...selectors,
          ]);
          assert.deepStrictEqual(
            faces.filter(([, sel]) => defaultSet.has(sel)),
            expected,
          );
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it("faceOverrides accepts role rules and surface density while refusing every press restyle", () => {
    const homeCss = [
      ".lf-icon-action { color: var(--lf-muted); font: var(--lf-font-ui); }",
      ".lf-icon-action[data-lf-disc]::before { background: var(--lf-chip); }",
      ":is(.lf-row, .lf-btn):hover { background: var(--lf-chip); }",
      '[data-lf-place="pin"]:hover > .lf-btn { border-color: var(--lf-accent); }',
      ":is(summary, .lf-dial-depth)::before { mask: url(a.svg); background: currentColor; }",
      '.lf-dial-depth.lf-btn[data-lf-tone="ok"] { color: var(--lf-ok-ink); }',
      ".lf-page .lf-btn { border-color: var(--lf-accent); }",
      '[class~="lf-page"] .lf-btn { border-color: var(--lf-accent); }',
      "#dial.lf-btn { color: var(--lf-accent); }",
      "@scope (.lf-page) { .lf-btn { color: var(--lf-accent); } }",
    ].join("\n");
    const awayCss = [
      ".lf-dial-depth { padding: 4px; opacity: 0; font: var(--lf-font-small); }",
      "a.lf-dial-depth { color: var(--lf-accent); }",
      ".lf-dial-depth { background-color: currentColor; }",
      ".lf-dial-depth:is(a, .lf-btn) { color: var(--lf-ink); }",
      ".lf-dial > .lf-btn:hover { box-shadow: none; }",
      '[class~="lf-btn"] { background: var(--lf-chip); }',
      ".lf-icon-action::before { mask: none; background: currentColor; }",
    ].join("\n");

    const refused = faceOverrides(
      [
        { name: "controls.css", label: "controls.css", css: homeCss },
        { name: "widget.css", label: "widget.css", css: awayCss },
      ],
      new Set(["lf-icon-action", "lf-btn", "lf-row"]),
      new Set(["lf-dial-depth"]),
      new Set(["controls.css"]),
    );
    assert.deepStrictEqual(
      refused.map(({ name, selector, reason }) => [name, selector, reason]),
      [
        [
          "controls.css",
          '.lf-dial-depth.lf-btn[data-lf-tone="ok"]',
          "names lf-dial-depth",
        ],
        ["controls.css", ".lf-page .lf-btn", "by where it stands"],
        ["controls.css", '[class~="lf-page"] .lf-btn', "by where it stands"],
        ["controls.css", "#dial.lf-btn", "by a name of its own"],
        ["controls.css", ".lf-btn", "by where it stands"],
        [
          "widget.css",
          ".lf-dial-depth",
          "away from its role's rules, names lf-dial-depth",
        ],
        [
          "widget.css",
          ".lf-dial-depth:is(a, .lf-btn)",
          "away from its role's rules, names lf-dial-depth",
        ],
        [
          "widget.css",
          ".lf-dial > .lf-btn:hover",
          "away from its role's rules, by where it stands",
        ],
        [
          "widget.css",
          '[class~="lf-btn"]',
          "away from its role's rules, by a name of its own",
        ],
        ["widget.css", ".lf-icon-action::before", "away from its role's rules"],
      ],
    );
  });

  it.live(
    "Leaf writes marks under its prefix, presses wear only their role's face, layout/delivery markers match CSS, and keydown listeners are pinned",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const browserDir = pathService.join(root, "browser");
        const controlFacesPath = pathService.join(
          browserDir,
          "runtime",
          "lib",
          "control-faces.js",
        );
        const pagePaintPath = pathService.join(
          browserDir,
          "runtime",
          "base",
          "page-paint.js",
        );
        const prepaintPath = pathService.join(browserDir, "runtime", "prepaint.js");

        const [jsModules, cssFiles, exampleWidgets] = yield* Effect.all(
          [
            readBundledNonVendor("js"),
            readBundledNonVendor("css"),
            fs
              .glob("*/widgets/*.js", {
                root: pathService.join(root, "examples", "packages"),
              })
              .pipe(
                Effect.map((rels) =>
                  rels
                    .sort()
                    .map((rel) => pathService.join(root, "examples", "packages", rel)),
                ),
              ),
          ],
          { concurrency: "unbounded" },
        );

        const keydownSources = [
          pathService.join(browserDir, "leaf.js"),
          ...(yield* fs.glob("**/*.js", {
            root: pathService.join(browserDir, "runtime"),
          }))
            .sort()
            .map((rel) => pathService.join(browserDir, "runtime", rel)),
          ...(yield* fs.glob("*/widgets/*.js", {
            root: pathService.join(root, "packages"),
          }))
            .sort()
            .map((rel) => pathService.join(root, "packages", rel)),
          ...exampleWidgets,
        ];

        const [marksRaw, literalsRaw, dressingsRaw, keydownRaw] = yield* Effect.all(
          [
            runJsFacts("marks", jsModules),
            runJsFacts("literals", [controlFacesPath, pagePaintPath, prepaintPath]),
            runJsFacts("dressings", jsModules),
            runJsFacts("keydown", keydownSources),
          ],
          { concurrency: 4 },
        );

        const literals = JSON.parse(literalsRaw) as Record<
          string,
          {
            readonly constants: Record<string, string>;
            readonly calls: Record<string, Array<Array<unknown>>>;
          }
        >;

        // 1. Marks prefix check (`lf-` classes and `data-lf-` attributes).
        const libraries = new Set([
          "data-code",
          "data-final-focus",
          "data-line-type",
          "task-list-item-checkbox",
        ]);
        const marksByFile = JSON.parse(marksRaw) as Record<
          string,
          Array<{ readonly line: number; readonly kind: string; readonly name: string }>
        >;
        const allMarks: Array<readonly [where: string, kind: string, name: string]> =
          [];
        for (const [mod, entries] of Object.entries(marksByFile)) {
          for (const entry of entries) {
            allMarks.push([
              `${pathService.relative(root, mod)}:${entry.line}`,
              entry.kind,
              entry.name,
            ]);
          }
        }
        assert.isAbove(allMarks.length, 1000, "the reading of marks is broken");

        const faceConstants = literals[controlFacesPath]!.constants;
        assert.isDefined(faceConstants["ACTION_FACES.commit"]);
        const faces = new Set<string>();
        for (const [key, value] of Object.entries(faceConstants)) {
          if (!key.startsWith("ACTION_FACES.")) continue;
          for (const name of value.split(/\s+/).filter(Boolean)) {
            faces.add(name);
            allMarks.push([key, "class", name]);
          }
        }
        const leaks = allMarks
          .filter(
            ([, kind, name]) =>
              !name.startsWith(kind === "attribute" ? "data-lf-" : "lf-") &&
              !libraries.has(name),
          )
          .map(([where, , name]) => `${where} ${name}`);
        assert.deepStrictEqual(leaks, []);

        // 2. Press role face exclusivity across all non-vendor stylesheets.
        const dressingsByFile = JSON.parse(dressingsRaw) as Record<
          string,
          Array<{ readonly classes: Array<string> }>
        >;
        const placed = new Set<string>();
        for (const list of Object.values(dressingsByFile)) {
          for (const entry of list) {
            for (const cls of entry.classes) {
              if (!faces.has(cls)) placed.add(cls);
            }
          }
        }
        for (const expectedFace of ["lf-icon-action", "lf-btn", "lf-row"]) {
          assert.isTrue(faces.has(expectedFace), expectedFace);
        }
        for (const expectedPlaced of ["lf-compose-dictate", "lf-fp-tab"]) {
          assert.isTrue(placed.has(expectedPlaced), expectedPlaced);
        }
        const sheets = yield* Effect.forEach(cssFiles, (file) =>
          fs.readFileString(file).pipe(
            Effect.map((css) => ({
              name: pathService.basename(file),
              label: pathService.relative(root, file),
              css,
            })),
          ),
        );
        const pressViolations = faceOverrides(
          sheets,
          faces,
          placed,
          new Set(["controls.css"]),
        );
        assert.deepStrictEqual(
          pressViolations.map((v) => `${v.label}: ${v.selector} (${v.reason})`),
          [],
        );

        // 3. Layer CSS consumes runtime layout & served-document state markers.
        const baseCss = yield* fs.readFileString(
          pathService.join(browserDir, "base.css"),
        );
        const marksCss = yield* fs.readFileString(
          pathService.join(browserDir, "styles", "components", "element-marks.css"),
        );
        const questionAttr = `[${literals[pagePaintPath]!.constants["RUNTIME_PAINT_ATTRIBUTE.question"]}]`;
        assert.include(baseCss + marksCss, questionAttr);

        const served = pageDelivery(
          new Map([
            [
              "/runtime/bootstrap.js",
              { data: new Uint8Array(0), mime: "application/javascript" },
            ],
          ]),
          { serverId: "server", layerId: "layer", pageRoot: "/", assetRoot: "" },
        );
        assert.isTrue("data-lf-live" in (served.htmlAttributes ?? {}));
        assert.include(baseCss, "html[data-lf-live]");
        assert.isTrue(
          (literals[prepaintPath]!.calls["toggleAttribute"] ?? []).some(
            (args) => args[0] === "data-lf-interactive" && args[1] === true,
          ),
        );
        assert.include(baseCss, "html[data-lf-interactive]");
        assert.notInclude(baseCss, 'script[type="module"][src="/leaf.js"]');

        // 4. Every runtime/widget keydown listener is accounted for.
        const keydownCounts: Record<string, number> = {};
        for (const item of keydownRaw.trim().split(/\s+/).filter(Boolean)) {
          const name = item.split(":")[0]!;
          keydownCounts[name] = (keydownCounts[name] ?? 0) + 1;
        }
        assert.deepStrictEqual(keydownCounts, {
          "controller.js": 2,
          "keyboard.js": 1,
          "keys.js": 1,
          "user-inputs.js": 1,
          "native-selection.js": 1,
          "prepaint.js": 1,
          "text-field.js": 1,
          "focus.js": 1,
          "user-place.js": 1,
          "interaction-log.js": 1,
          "block-controls.js": 1,
          "controls.js": 1,
          "field-keys.js": 2,
          "command-reference.js": 1,
          "panel-view.js": 1,
          "media.js": 1,
          "lf-file-tree.js": 1,
          "lf-playground.js": 1,
        });
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
