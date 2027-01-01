/** Cross-file `$public-styling` boundary, stale-doc, alias, and `--lf-paper` contracts. */
import { isFunctionNode } from "@csstools/css-parser-algorithms";
import { TokenType, tokenize } from "@csstools/css-tokenizer";
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { parseSync } from "oxc-parser";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { pluginRoot } from "../storage/files";
import {
  cssDeclarations,
  cssSelectorClasses,
  isIdent,
  meaningfulValues,
  parseStylesheet,
  serializeComponentValues,
} from "./css";
import { parseSourceDocument } from "./html";
import { leafIdioms } from "./registry";
import {
  extractCssSetProperties,
  extractJsSetProperties,
  extractSpelledDataLfAttributes,
} from "./styles";

const NAME_RE = /(?<![\w-])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w-])/g;
const CLASS_SOURCE = "(?<![\\w/-])lf-[a-z0-9]+(?:-[a-z0-9]+)*(?![\\w-])";
const CLASS_RE = new RegExp(CLASS_SOURCE, "g");
const LF_CLASS_NAME_RE = /^lf-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SELECTOR_CLASS_RE = new RegExp(`(?<![/-])\\.(${CLASS_SOURCE})`, "g");
const CLASS_VALUE_RE =
  /(?<![\w-])(?:class|className|"class")\s*(?:[:=]|\(|\+=)\s*["'`]([^"'`]*)["'`]/g;
const CLASS_LIST_RE = /\.classList\.(?:add|remove|toggle|contains|replace)\(([^)]*)\)/g;
const PAPER_TOKEN_RE = /(?<![\w-])--lf-paper(?![\w-])/g;
const SURFACE_PAPER_JS_RE =
  /["']--lf-surface["']\s*:\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]|\.setProperty\(\s*["']--lf-surface["']\s*,\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]|(?<![\w-])--lf-surface\s*:\s*[^;{}"'`]*--lf-paper/g;

const stripCssComments = (text: string): string =>
  tokenize({ css: text })
    .map(([type, raw]) =>
      type === TokenType.Comment ? raw.replace(/[^\n]/g, " ") : raw,
    )
    .join("");

const stripJsComments = (filePath: string, text: string): string => {
  const { comments } = parseSync(filePath, text);
  if (comments.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const comment of comments) {
    out += text.slice(cursor, comment.start);
    out += text.slice(comment.start, comment.end).replace(/[^\n]/g, " ");
    cursor = comment.end;
  }
  return out + text.slice(cursor);
};

const stripCodeComments = (filePath: string, text: string): string => {
  if (filePath.endsWith(".py")) return text;
  if (filePath.endsWith(".css")) return stripCssComments(text);
  return stripJsComments(filePath, text);
};

const cssLeafProperties = (css: string): Set<string> => {
  const props = new Set<string>();
  for (const token of tokenize({ css })) {
    if (token[0] === TokenType.Ident && token[4].value.startsWith("--lf-")) {
      props.add(token[4].value);
    }
  }
  return props;
};

const globFiles = Effect.fnUntraced(function* (
  roots: ReadonlyArray<string>,
  pattern: string,
  options?: { readonly excludeVendorAndDts?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const patterns = options?.excludeVendorAndDts
    ? [pattern, "!**/vendor/**", "!**/*.d.ts"]
    : pattern;
  const out: Array<string> = [];
  for (const root of roots) {
    for (const rel of (yield* fs.glob(patterns, { root })).sort()) {
      out.push(pathService.join(root, rel));
    }
  }
  return out;
});

const readCode = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(filePath);
  return stripCodeComments(filePath, text);
});

const declaredNames = (where: string, text: string): Set<string> => {
  if (where.endsWith(".css")) return new Set(extractCssSetProperties(text));
  if (where.endsWith(".html")) {
    const names = new Set<string>();
    for (const sheet of parseSourceDocument(text).deliveredSheets()) {
      const css = sheet.declarations ? `:root{${sheet.css}}` : sheet.css;
      for (const name of extractCssSetProperties(css)) names.add(name);
    }
    return names;
  }
  if (where.endsWith(".js") || where.endsWith(".ts")) {
    return new Set(extractJsSetProperties(text).names);
  }
  return new Set();
};

const matchAllStrings = (text: string, re: RegExp, group = 0): Set<string> => {
  const out = new Set<string>();
  for (const match of text.matchAll(re)) {
    const value = match[group];
    if (value !== undefined) out.add(value);
  }
  return out;
};

/** The `lf-*` classes script spells: in selectors, `class` values, and `classList` calls. */
const scriptClasses = (text: string): Set<string> => {
  const out = matchAllStrings(text, SELECTOR_CLASS_RE, 1);
  for (const re of [CLASS_VALUE_RE, CLASS_LIST_RE]) {
    for (const value of matchAllStrings(text, re, 1)) {
      for (const name of matchAllStrings(value, CLASS_RE)) out.add(name);
    }
  }
  return out;
};

const leafNames = Effect.fnUntraced(function* (rootDir: string) {
  const pathService = yield* Path.Path;
  const kernel = yield* globFiles(
    [
      pathService.join(rootDir, "browser"),
      pathService.join(rootDir, "server", "render", "render-probes"),
    ],
    "**/*.{css,js,ts,py}",
    { excludeVendorAndDts: true },
  );
  const properties = new Set<string>();
  const classes = new Set<string>();
  const attributes = new Set<string>();
  const fs = yield* FileSystem.FileSystem;
  for (const source of kernel) {
    if (pathService.extname(source) === ".css") {
      const css = yield* fs.readFileString(source);
      for (const name of cssLeafProperties(css)) properties.add(name);
      for (const name of cssSelectorClasses(css)) {
        if (LF_CLASS_NAME_RE.test(name)) classes.add(name);
      }
      for (const name of extractSpelledDataLfAttributes(stripCssComments(css))) {
        attributes.add(name);
      }
      continue;
    }
    const stripped = yield* readCode(source);
    for (const name of matchAllStrings(stripped, NAME_RE)) {
      if (name.startsWith("--lf-")) properties.add(name);
    }
    for (const name of scriptClasses(stripped)) classes.add(name);
    for (const name of extractSpelledDataLfAttributes(stripped)) {
      attributes.add(name);
    }
  }
  return { properties, classes, attributes };
});

const publicStyling = () => ({
  properties: new Set(kernelRegistry["$public-styling"].properties),
  classes: new Set(kernelRegistry["$public-styling"].classes),
  attributes: new Set(kernelRegistry["$public-styling"].attributes),
});

const markAttributes = (): ReadonlySet<string> => {
  const { description: _, ...marks } = kernelRegistry.$marks;
  return new Set(Object.values(marks).map(({ attribute }) => attribute));
};

const idiomClasses = (): ReadonlySet<string> => {
  const classes = new Set<string>();
  for (const key of Object.keys(leafIdioms())) {
    for (const match of key.matchAll(/\.(lf-[\w-]+)/g)) {
      if (match[1] !== undefined) classes.add(match[1]);
    }
  }
  return classes;
};

const directPaperReads = (text: string, suffix: string): Array<string> => {
  if (suffix === ".css") {
    const reads: Array<string> = [];
    for (const decl of cssDeclarations(parseStylesheet(text))) {
      const value = serializeComponentValues(decl.value).trim();
      if (
        new RegExp(PAPER_TOKEN_RE.source).test(value) &&
        decl.name !== "--lf-surface"
      ) {
        reads.push(`${decl.name}: ${value}`);
      }
    }
    return reads;
  }

  const stripped = stripCodeComments(`probe${suffix}`, text);
  const allowed: Array<readonly [number, number]> = [];
  for (const match of stripped.matchAll(SURFACE_PAPER_JS_RE)) {
    if (match.index !== undefined) {
      allowed.push([match.index, match.index + match[0].length]);
    }
  }

  const reads: Array<string> = [];
  for (const match of stripped.matchAll(PAPER_TOKEN_RE)) {
    const start = match.index;
    if (start === undefined) continue;
    const end = start + match[0].length;
    if (allowed.some(([a, b]) => a <= start && end <= b)) continue;
    const lineStart = stripped.lastIndexOf("\n", start) + 1;
    const lineEnd = stripped.indexOf("\n", end);
    reads.push(stripped.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim());
  }
  return reads;
};

describe("server/source/theme-tokens", () => {
  it.live(
    "teaches only $public-styling tokens across examples, registries, and package instructions",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const assetsDir = pathService.join(rootDir, "browser");
        const packagesDir = pathService.join(rootDir, "packages");

        const { properties: publicProps } = publicStyling();
        for (const core of ["--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"]) {
          expect(
            publicProps.has(core),
            "this reading has stopped finding $public-styling properties",
          ).toBe(true);
        }

        const { properties: kernelProps } = yield* leafNames(rootDir);
        const generatedPrefixes: Array<string> = [];
        for (const source of yield* globFiles([packagesDir], "**/*.{js,ts}", {
          excludeVendorAndDts: true,
        })) {
          for (const match of (yield* readCode(source)).matchAll(
            /`(--lf-[a-z0-9-]+-)\$\{/g,
          )) {
            if (match[1] !== undefined) generatedPrefixes.push(match[1]);
          }
        }

        const taught = new Map<string, string>();
        for (const full of yield* globFiles(
          [pathService.join(rootDir, "examples")],
          "**/*.{html,css,js}",
        )) {
          taught.set(
            pathService.relative(rootDir, full).replaceAll("\\", "/"),
            yield* fs.readFileString(full),
          );
        }
        for (const full of yield* globFiles(
          [assetsDir, packagesDir],
          "**/registry.json",
        )) {
          const entries = JSON.parse(yield* fs.readFileString(full)) as Record<
            string,
            Record<string, unknown>
          >;
          const chunks: Array<string> = [];
          for (const [name, entry] of Object.entries(entries)) {
            if (name.startsWith("$")) continue;
            for (const key of ["example", "instructions", "description"]) {
              chunks.push(String(entry[key] ?? ""));
            }
          }
          taught.set(
            pathService.relative(rootDir, full).replaceAll("\\", "/"),
            chunks.join("\n"),
          );
        }
        for (const full of yield* globFiles(
          [assetsDir, packagesDir],
          "**/instructions/*.md",
        )) {
          taught.set(
            pathService.relative(rootDir, full).replaceAll("\\", "/"),
            yield* fs.readFileString(full),
          );
        }

        const privateTokens: Array<string> = [];
        for (const [where, text] of taught) {
          const own = declaredNames(where, text);
          const parts = where.split("/");
          if (parts[0] === "packages" && parts[1] !== undefined) {
            for (const src of yield* globFiles(
              [pathService.join(packagesDir, parts[1])],
              "**/*.{css,js,ts,py}",
              { excludeVendorAndDts: true },
            )) {
              for (const name of matchAllStrings(
                yield* fs.readFileString(src),
                NAME_RE,
              )) {
                own.add(name);
              }
            }
          }
          for (const name of matchAllStrings(text, NAME_RE)) {
            if (!name.startsWith("--lf-")) continue;
            if (publicProps.has(name) || own.has(name)) continue;
            if (
              kernelProps.has(name) ||
              !generatedPrefixes.some((prefix) => name.startsWith(prefix))
            ) {
              privateTokens.push(`${where}: ${name}`);
            }
          }
        }
        privateTokens.sort();
        expect(
          privateTokens,
          "these teach a `--lf-` property not declared in $public-styling " +
            "(browser/runtime/kernel-registry.json); use a public token or add it to " +
            "$public-styling:\n  " +
            privateTokens.join("\n  "),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "ensures bundled packages name only $public-styling tokens, classes, or attributes",
    () =>
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const packagesDir = pathService.join(rootDir, "packages");

        const { properties, classes, attributes } = yield* leafNames(rootDir);
        expect(
          properties.has("--lf-ink") &&
            properties.has("--lf-top") &&
            classes.has("lf-ui") &&
            classes.has("lf-rows"),
          "this reading has stopped finding Leaf's own names",
        ).toBe(true);

        const {
          properties: publicProps,
          classes: publicCls,
          attributes: publicAttrs,
        } = publicStyling();
        const allowedClasses = new Set([...publicCls, ...idiomClasses()]);
        const allowedAttributes = new Set([...publicAttrs, ...markAttributes()]);

        const leaned: Array<readonly [string, string]> = [];
        for (const source of yield* globFiles([packagesDir], "**/*.{css,js,ts,py}", {
          excludeVendorAndDts: true,
        })) {
          const rel = pathService.relative(rootDir, source).replaceAll("\\", "/");
          const stripped = yield* readCode(source);
          const names = new Set<string>();
          for (const prop of matchAllStrings(stripped, NAME_RE)) {
            if (properties.has(prop)) names.add(prop);
          }
          for (const cls of matchAllStrings(stripped, CLASS_RE)) {
            if (classes.has(cls)) names.add(cls);
          }
          for (const attr of extractSpelledDataLfAttributes(stripped)) {
            if (attributes.has(attr)) names.add(attr);
          }
          for (const name of names) leaned.push([rel, name]);
        }

        expect(
          new Set(leaned.map(([, name]) => name)).size,
          "this reading has stopped finding what the packages read",
        ).toBeGreaterThan(50);

        const privateNames = leaned
          .filter(
            ([, name]) =>
              !publicProps.has(name) &&
              !allowedClasses.has(name) &&
              !allowedAttributes.has(name),
          )
          .map(([where, name]) => `${where}: ${name}`)
          .sort();
        expect(
          privateNames,
          "these name a property, class, or data-lf-* attribute of Leaf's not declared " +
            "in $public-styling, $marks (browser/runtime/kernel-registry.json), or " +
            "browser/registry.json idioms. The public interface stays small, so first " +
            "take the name out of the package: prefix widget-private attributes with " +
            "the widget name (`data-lf-<widget>-*`), move a token only this package " +
            "reads into the package, or write the value from declared tokens or with a " +
            "declared class or role. Add the name to $public-styling only where " +
            "several packages read it, a theme chooses it, or it states a fact about " +
            "the box that a sheet can't get another way:\n  " +
            privateNames.join("\n  "),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "verifies every $public-styling name is used by Leaf and does not duplicate idioms",
    () =>
      Effect.gen(function* () {
        const rootDir = yield* pluginRoot();
        const { properties, classes, attributes } = yield* leafNames(rootDir);
        const {
          properties: publicProps,
          classes: publicCls,
          attributes: publicAttrs,
        } = publicStyling();
        const idioms = idiomClasses();

        const unusedProps = [...publicProps]
          .filter((name) => !properties.has(name))
          .sort();
        const unusedClasses = [...publicCls]
          .filter((name) => !classes.has(name))
          .sort();
        const unusedAttrs = [...publicAttrs]
          .filter((name) => !attributes.has(name))
          .sort();
        const duplicateIdioms = [...publicCls]
          .filter((name) => idioms.has(name))
          .sort();

        expect(
          unusedProps,
          `$public-styling.properties lists properties Leaf never uses: ${JSON.stringify(unusedProps)}`,
        ).toEqual([]);
        expect(
          unusedClasses,
          `$public-styling.classes lists classes Leaf never uses: ${JSON.stringify(unusedClasses)}`,
        ).toEqual([]);
        expect(
          unusedAttrs,
          `$public-styling.attributes lists attributes Leaf never uses: ${JSON.stringify(unusedAttrs)}`,
        ).toEqual([]);
        expect(
          duplicateIdioms,
          `$public-styling.classes duplicates browser/registry.json idioms: ${JSON.stringify(duplicateIdioms)}`,
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "verifies every --lf- token, .lf- class, and data-lf- attribute cited in skills/leaf docs is declared",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();

        const {
          properties: publicProps,
          classes: publicCls,
          attributes: publicAttrs,
        } = publicStyling();
        const allowedClasses = new Set([...publicCls, ...idiomClasses()]);
        const allowedAttributes = new Set([...publicAttrs, ...markAttributes()]);
        const widgetAttrPrefixes: Array<string> = [];
        for (const full of yield* globFiles(
          [pathService.join(rootDir, "packages")],
          "**/registry.json",
        )) {
          const entries = JSON.parse(yield* fs.readFileString(full)) as Record<
            string,
            unknown
          >;
          for (const key of Object.keys(entries)) {
            if (key.startsWith("lf-")) widgetAttrPrefixes.push(`data-${key}-`);
          }
        }
        const skillDocs = [
          pathService.join(rootDir, "skills", "leaf", "SKILL.md"),
          ...(yield* globFiles(
            [pathService.join(rootDir, "skills", "leaf", "references")],
            "*.md",
          )),
        ];

        const documented = new Set<string>();
        const documentedClasses = new Set<string>();
        const documentedAttrs = new Set<string>();
        for (const docPath of skillDocs) {
          const text = yield* fs.readFileString(docPath);
          for (const name of matchAllStrings(text, NAME_RE)) {
            if (name.startsWith("--lf-")) documented.add(name);
          }
          for (const cls of scriptClasses(text)) {
            documentedClasses.add(cls);
          }
          for (const attr of extractSpelledDataLfAttributes(text)) {
            documentedAttrs.add(attr);
          }
        }
        for (const core of ["--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"]) {
          expect(
            documented.has(core),
            "this reading has stopped finding tokens named in skills/leaf docs",
          ).toBe(true);
        }
        for (const core of ["lf-tag", "lf-picked", "lf-scroll", "lf-recommended"]) {
          expect(
            documentedClasses.has(core),
            "this reading has stopped finding classes named in skills/leaf docs",
          ).toBe(true);
        }

        const stale = [...documented].filter((name) => !publicProps.has(name)).sort();
        const staleClasses = [...documentedClasses]
          .filter((name) => !allowedClasses.has(name))
          .sort();
        const staleAttrs = [...documentedAttrs]
          .filter(
            (name) =>
              !allowedAttributes.has(name) &&
              !widgetAttrPrefixes.some((prefix) => name.startsWith(prefix)),
          )
          .sort();
        expect(
          stale,
          `the references name properties not in $public-styling.properties: ${JSON.stringify(stale)}`,
        ).toEqual([]);
        expect(
          staleClasses,
          `the references name classes not in $public-styling.classes or browser/registry.json idioms: ${JSON.stringify(staleClasses)}`,
        ).toEqual([]);
        expect(
          staleAttrs,
          `the references name attributes not in $public-styling.attributes or $marks: ${JSON.stringify(staleAttrs)}`,
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live("rejects unrestated alias tokens in browser/styles/tokens.css", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const pathService = yield* Path.Path;
      const rootDir = yield* pluginRoot();
      const assetsDir = pathService.join(rootDir, "browser");
      const packagesDir = pathService.join(rootDir, "packages");

      const tokensText = yield* fs.readFileString(
        pathService.join(assetsDir, "styles", "tokens.css"),
      );
      const aliases: Array<readonly [string, string]> = [];
      for (const decl of cssDeclarations(parseStylesheet(tokensText))) {
        if (!decl.name.startsWith("--lf-")) continue;
        const values = meaningfulValues(decl.value);
        const only = values.length === 1 ? values[0] : undefined;
        if (
          only !== undefined &&
          isFunctionNode(only) &&
          only.getName().toLowerCase() === "var"
        ) {
          const args = meaningfulValues(only.value);
          const target = args.length === 1 ? args[0] : undefined;
          if (
            target !== undefined &&
            isIdent(target) &&
            target.value[4].value.startsWith("--lf-")
          ) {
            aliases.push([decl.name, target.value[4].value]);
          }
        }
      }
      expect(
        aliases.length,
        "this reading has stopped finding tokens.css's declarations",
      ).toBeGreaterThan(0);

      const declarationCounts = new Map<string, number>();
      for (const full of yield* globFiles([assetsDir, packagesDir], "**/*.css", {
        excludeVendorAndDts: true,
      })) {
        const sheet = yield* fs.readFileString(full);
        for (const decl of cssDeclarations(parseStylesheet(sheet))) {
          if (decl.name.startsWith("--lf-")) {
            declarationCounts.set(
              decl.name,
              (declarationCounts.get(decl.name) ?? 0) + 1,
            );
          }
        }
      }

      const onlyNames: Array<string> = [];
      for (const [name, target] of aliases) {
        if (declarationCounts.get(name) === 1) {
          onlyNames.push(`${name}: var(${target})`);
        }
      }
      onlyNames.sort();
      expect(
        onlyNames,
        "these tokens are only another name for the token they read, and no scope " +
          "restates them; read the token they name instead:\n  " +
          onlyNames.join("\n  "),
      ).toEqual([]);
    }).pipe(Effect.provide(BunServices.layer)),
  );

  it("directPaperReads allows --lf-surface resets and rejects direct --lf-paper reads", () => {
    const goodCss = `
    @scope (lf-demo) {
      .canvas {
        --lf-surface: var(--lf-paper);
        background: var(--lf-surface);
      }
      .split::backdrop {
        --lf-surface: light-dark(var(--lf-field), var(--lf-paper));
        background: var(--lf-surface);
      }
      /* background: var(--lf-paper); */
    }
    `;
    expect(directPaperReads(goodCss, ".css")).toEqual([]);

    const badCss = `
    .frame { background: var(--lf-paper); }
    .mix { fill: color-mix(in srgb, var(--lf-ink) 12%, var(--lf-paper)); }
    .alias { --lf-bg: var(--lf-paper); }
    .modal::backdrop { background: var(--lf-paper); }
    `;
    expect(directPaperReads(badCss, ".css")).toEqual([
      "background: var(--lf-paper)",
      "fill: color-mix(in srgb, var(--lf-ink) 12%, var(--lf-paper))",
      "--lf-bg: var(--lf-paper)",
      "background: var(--lf-paper)",
    ]);

    const goodTs = `
    const theme = {
      ".cm-gutters": {
        "--lf-surface": "var(--lf-paper)",
        backgroundColor: "var(--lf-surface)",
      },
    };
    el.style.setProperty("--lf-surface", "var(--lf-paper)");
    const sheet = \`.x { --lf-surface: var(--lf-paper); background: var(--lf-surface); }\`;
    // backgroundColor: "var(--lf-paper)",
    `;
    expect(directPaperReads(goodTs, ".ts")).toEqual([]);

    const badTs = `
    const theme = { ".cm-gutters": { backgroundColor: "var(--lf-paper)" } };
    el.style.setProperty("--lf-bg", "var(--lf-paper)");
    const sheet = \`.x { --lf-surface: var(--lf-card); background: var(--lf-paper); }\`;
    const withSlashes = "foo // bar var(--lf-paper)";
    `;
    expect(directPaperReads(badTs, ".ts")).toHaveLength(4);
  });

  it.live(
    "ensures bundled widget packages read --lf-paper only through --lf-surface resets",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const packagesDir = pathService.join(rootDir, "packages");

        const widgetSources = (yield* globFiles([packagesDir], "**/*.{css,js,ts,py}", {
          excludeVendorAndDts: true,
        })).filter((source) => pathService.basename(source) !== "theme.css");

        const surfaceResets = new Set<string>();
        const direct: Array<string> = [];
        for (const source of widgetSources) {
          const rel = pathService.relative(rootDir, source).replaceAll("\\", "/");
          if (new RegExp(PAPER_TOKEN_RE.source).test(yield* readCode(source))) {
            surfaceResets.add(rel);
          }
          for (const read of directPaperReads(
            yield* fs.readFileString(source),
            pathService.extname(source),
          )) {
            direct.push(`${rel}: ${read}`);
          }
        }

        for (const expected of [
          "packages/file-editor/defaults.css",
          "packages/file-editor/widgets/editor.ts",
        ]) {
          expect(
            surfaceResets.has(expected),
            "this reading has stopped finding bundled package `--lf-surface` resets",
          ).toBe(true);
        }

        direct.sort();
        expect(
          direct,
          "bundled widget packages read `--lf-paper` only as the value of `--lf-surface` " +
            "(`--lf-surface: var(--lf-paper); background: var(--lf-surface)`):\n  " +
            direct.join("\n  "),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
