/**
 * Cross-file styling boundary and stale-doc contracts:
 * - Examples, widget registry entries, and package instructions read only
 *   `$public-styling` in `browser/runtime/kernel-registry.json` (or tokens
 *   declared by the page/package itself).
 * - Bundled packages lean only on `$public-styling` or kernel idiom classes
 *   declared in `browser/registry.json`.
 * - Every entry in `$public-styling` is used by Leaf and does not duplicate
 *   kernel idiom classes.
 * - Every `--lf-*` token cited in `skills/leaf/` docs is declared in
 *   `$public-styling.properties`.
 * - No theme token in `browser/styles/tokens.css` is an unrestated alias of
 *   another token.
 * - Bundled widget packages read `--lf-paper` only to reset `--lf-ground`.
 */
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Path, type PlatformError } from "effect";
import { describe, expect, it } from "vitest";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { pluginRoot } from "../storage/files";
import {
  cssDeclarations,
  parseStylesheet,
  serializeComponentValues,
} from "./css";
import { leafIdioms } from "./registry";

const NAME_RE = /(?<![\w-])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w-])/g;
const CLASS_SOURCE = "(?<![\\w/-])lf-[a-z0-9]+(?:-[a-z0-9]+)*(?![\\w-])";
const CLASS_RE = new RegExp(CLASS_SOURCE, "g");
const SHEET_CLASS_RE = new RegExp(`\\.(${CLASS_SOURCE})`, "g");
const CODE_COMMENT_RE = /\/\*[\s\S]*?\*\/|(?<![:"'`])\/\/[^\n]*/g;
const COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const DECLARED_RE =
  /(?<![\w-])(--[A-Za-z0-9_-]+)\s*:|@property\s+(--[A-Za-z0-9_-]+)/g;
const PAPER_TOKEN_RE = /(?<![\w-])--lf-paper(?![\w-])/g;
const GROUND_PAPER_JS_RE =
  /["']--lf-ground["']\s*:\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]|\.setProperty\(\s*["']--lf-ground["']\s*,\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]|(?<![\w-])--lf-ground\s*:\s*[^;{}"'`]*--lf-paper/g;

const SOURCE_SUFFIXES: ReadonlySet<string> = new Set([".css", ".js", ".ts", ".py"]);

const walkFiles = (
  rootDir: string,
): Effect.Effect<
  ReadonlyArray<string>,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const out: Array<string> = [];
    const visit = (
      dir: string,
    ): Effect.Effect<void, PlatformError.PlatformError> =>
      Effect.gen(function* () {
        const entries = [...(yield* fs.readDirectoryEntries(dir))].sort((a, b) =>
          a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
        );
        for (const entry of entries) {
          const full = pathService.join(dir, entry.name);
          if (entry.type === "Directory") {
            yield* visit(full);
          } else if (entry.type === "File") {
            out.push(full);
          }
        }
      });
    yield* visit(rootDir);
    out.sort();
    return out;
  });

const pathHasPart = (relPosix: string, segment: string): boolean =>
  relPosix.split("/").includes(segment);

const listSources = (roots: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const pathService = yield* Path.Path;
    const out: Array<string> = [];
    for (const root of roots) {
      const files = yield* walkFiles(root);
      for (const full of files) {
        const rel = pathService.relative(root, full).replaceAll("\\", "/");
        const base = pathService.basename(full);
        const ext = pathService.extname(full);
        if (
          SOURCE_SUFFIXES.has(ext) &&
          !pathHasPart(rel, "vendor") &&
          !base.endsWith(".d.ts")
        ) {
          out.push(full);
        }
      }
    }
    return out;
  });

const readCode = Effect.fn("themeTokens.readCode")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const text = yield* fs.readFileString(filePath);
  return pathService.extname(filePath) === ".py"
    ? text
    : text.replace(CODE_COMMENT_RE, "");
});

const declaredNames = (text: string): Set<string> => {
  const names = new Set<string>();
  const stripped = text.replace(COMMENT_RE, "");
  for (const match of stripped.matchAll(DECLARED_RE)) {
    const name = match[1] ?? match[2];
    if (name !== undefined) names.add(name);
  }
  return names;
};

const matchAllStrings = (text: string, re: RegExp, group = 0): Set<string> => {
  const out = new Set<string>();
  for (const match of text.matchAll(re)) {
    const value = match[group];
    if (value !== undefined) out.add(value);
  }
  return out;
};

const leafNames = Effect.fn("themeTokens.leafNames")(function* (rootDir: string) {
  const pathService = yield* Path.Path;
  const kernel = yield* listSources([
    pathService.join(rootDir, "browser"),
    pathService.join(rootDir, "server", "render", "render-probes"),
  ]);
  const properties = new Set<string>();
  const classes = new Set<string>();
  for (const source of kernel) {
    const stripped = yield* readCode(source);
    for (const name of matchAllStrings(stripped, NAME_RE)) {
      if (name.startsWith("--lf-")) properties.add(name);
    }
    if (pathService.extname(source) === ".css") {
      for (const name of matchAllStrings(stripped, SHEET_CLASS_RE, 1)) {
        classes.add(name);
      }
    }
  }
  return { properties, classes };
});

const publicStyling = (): {
  readonly properties: ReadonlySet<string>;
  readonly classes: ReadonlySet<string>;
} => {
  const section = kernelRegistry["$public-styling"];
  return {
    properties: new Set(section.properties),
    classes: new Set(section.classes),
  };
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

const escapeRegex = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every `--lf-paper` read outside a `--lf-ground` reset in CSS or JS/TS/Py source. */
export const directPaperReads = (text: string, suffix: string): Array<string> => {
  if (suffix === ".css") {
    const reads: Array<string> = [];
    for (const decl of cssDeclarations(parseStylesheet(text))) {
      const value = serializeComponentValues(decl.value).trim();
      if (
        new RegExp(PAPER_TOKEN_RE.source).test(value) &&
        decl.name !== "--lf-ground"
      ) {
        reads.push(`${decl.name}: ${value}`);
      }
    }
    return reads;
  }

  const stripped = suffix === ".py" ? text : text.replace(CODE_COMMENT_RE, "");
  const allowed: Array<readonly [number, number]> = [];
  for (const match of stripped.matchAll(GROUND_PAPER_JS_RE)) {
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
    const line = stripped
      .slice(lineStart, lineEnd === -1 ? undefined : lineEnd)
      .trim();
    reads.push(line);
  }
  return reads;
};

describe("server/source/theme-tokens", () => {
  it("teaches only $public-styling tokens across examples, registries, and package instructions", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const assetsDir = pathService.join(rootDir, "browser");
        const packagesDir = pathService.join(rootDir, "packages");

        const { properties: publicProps } = publicStyling();
        for (const core of ["--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"]) {
          expect(publicProps.has(core)).toBe(true);
        }

        const { properties: kernelProps } = yield* leafNames(rootDir);
        const generatedPrefixes: Array<string> = [];
        for (const source of yield* listSources([packagesDir])) {
          const ext = pathService.extname(source);
          if (ext !== ".js" && ext !== ".ts") continue;
          const stripped = yield* readCode(source);
          for (const match of stripped.matchAll(/`(--lf-[a-z0-9-]+-)\$\{/g)) {
            if (match[1] !== undefined) generatedPrefixes.push(match[1]);
          }
        }

        const taught = new Map<string, string>();
        for (const full of yield* walkFiles(pathService.join(rootDir, "examples"))) {
          const ext = pathService.extname(full);
          if (ext === ".html" || ext === ".css" || ext === ".js") {
            const rel = pathService.relative(rootDir, full).replaceAll("\\", "/");
            taught.set(rel, yield* fs.readFileString(full));
          }
        }
        for (const root of [assetsDir, packagesDir]) {
          for (const full of yield* walkFiles(root)) {
            const rel = pathService.relative(rootDir, full).replaceAll("\\", "/");
            if (pathService.basename(full) === "registry.json") {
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
              taught.set(rel, chunks.join("\n"));
            } else if (
              pathService.basename(pathService.dirname(full)) === "instructions" &&
              pathService.extname(full) === ".md"
            ) {
              taught.set(rel, yield* fs.readFileString(full));
            }
          }
        }

        const packageNamesCache = new Map<string, ReadonlySet<string>>();
        const ownNames = Effect.fnUntraced(function* (rel: string, text: string) {
          const names = declaredNames(text);
          const parts = rel.split("/");
          if (parts[0] === "packages" && parts[1] !== undefined) {
            const pkgKey = parts[1];
            let pkgNames = packageNamesCache.get(pkgKey);
            if (pkgNames === undefined) {
              const collected = new Set<string>();
              for (const src of yield* listSources([
                pathService.join(packagesDir, pkgKey),
              ])) {
                for (const name of matchAllStrings(
                  yield* fs.readFileString(src),
                  NAME_RE,
                )) {
                  collected.add(name);
                }
              }
              pkgNames = collected;
              packageNamesCache.set(pkgKey, pkgNames);
            }
            for (const name of pkgNames) names.add(name);
          }
          return names;
        });

        const privateTokens: Array<string> = [];
        for (const [where, text] of taught) {
          const own = yield* ownNames(where, text);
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
          "these teach a `--lf-` property not declared in $public-styling",
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("ensures bundled packages name only $public-styling tokens or kernel idiom classes", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const packagesDir = pathService.join(rootDir, "packages");

        const { properties, classes } = yield* leafNames(rootDir);
        expect(properties.has("--lf-ink")).toBe(true);
        expect(properties.has("--lf-top")).toBe(true);
        expect(classes.has("lf-ui")).toBe(true);
        expect(classes.has("lf-rows")).toBe(true);

        const { properties: publicProps, classes: publicCls } = publicStyling();
        const allowedClasses = new Set([...publicCls, ...idiomClasses()]);

        const leaned: Array<readonly [string, string]> = [];
        for (const source of yield* listSources([packagesDir])) {
          const rel = pathService.relative(rootDir, source).replaceAll("\\", "/");
          const stripped = yield* readCode(source);
          const names = new Set<string>();
          for (const prop of matchAllStrings(stripped, NAME_RE)) {
            if (properties.has(prop)) names.add(prop);
          }
          for (const cls of matchAllStrings(stripped, CLASS_RE)) {
            if (classes.has(cls)) names.add(cls);
          }
          for (const name of names) leaned.push([rel, name]);
        }

        const distinctLeaned = new Set(leaned.map(([, name]) => name));
        expect(distinctLeaned.size).toBeGreaterThan(100);

        const privateNames = leaned
          .filter(
            ([, name]) => !publicProps.has(name) && !allowedClasses.has(name),
          )
          .map(([where, name]) => `${where}: ${name}`)
          .sort();
        expect(
          privateNames,
          "these name a property or class of Leaf's not declared in $public-styling or browser/registry.json idioms",
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("verifies every $public-styling name is used by Leaf and does not duplicate idioms", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const rootDir = yield* pluginRoot();
        const { properties, classes } = yield* leafNames(rootDir);
        const { properties: publicProps, classes: publicCls } = publicStyling();
        const idioms = idiomClasses();

        const unusedProps = [...publicProps]
          .filter((name) => !properties.has(name))
          .sort();
        const unusedClasses = [...publicCls]
          .filter((name) => !classes.has(name))
          .sort();
        const duplicateIdioms = [...publicCls]
          .filter((name) => idioms.has(name))
          .sort();

        expect(unusedProps).toEqual([]);
        expect(unusedClasses).toEqual([]);
        expect(duplicateIdioms).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("verifies every --lf- token cited in skills/leaf docs is in $public-styling.properties", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();

        const { properties: publicProps } = publicStyling();
        const refsDir = pathService.join(rootDir, "skills", "leaf", "references");
        const refEntries = [...(yield* fs.readDirectoryEntries(refsDir))]
          .filter((e) => e.type === "File" && e.name.endsWith(".md"))
          .map((e) => pathService.join(refsDir, e.name))
          .sort();
        const skillDocs = [
          pathService.join(rootDir, "skills", "leaf", "SKILL.md"),
          ...refEntries,
        ];

        const documented = new Set<string>();
        for (const docPath of skillDocs) {
          for (const name of matchAllStrings(
            yield* fs.readFileString(docPath),
            NAME_RE,
          )) {
            if (name.startsWith("--lf-")) documented.add(name);
          }
        }
        for (const core of ["--lf-paper", "--lf-ink", "--lf-accent", "--lf-muted"]) {
          expect(documented.has(core)).toBe(true);
        }

        const stale = [...documented]
          .filter((name) => !publicProps.has(name))
          .sort();
        expect(stale).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("rejects unrestated alias tokens in browser/styles/tokens.css", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const assetsDir = pathService.join(rootDir, "browser");
        const packagesDir = pathService.join(rootDir, "packages");

        const tokensText = (
          yield* fs.readFileString(pathService.join(assetsDir, "styles", "tokens.css"))
        ).replace(COMMENT_RE, "");
        const aliases: Array<readonly [string, string]> = [];
        for (const match of tokensText.matchAll(
          /(?<![\w-])(--lf-[\w-]+)\s*:\s*var\((--lf-[\w-]+)\)\s*;/g,
        )) {
          aliases.push([match[1]!, match[2]!]);
        }
        expect(aliases.length).toBeGreaterThan(0);

        const shippedSheets: Array<string> = [];
        for (const root of [assetsDir, packagesDir]) {
          for (const full of yield* walkFiles(root)) {
            const rel = pathService.relative(root, full).replaceAll("\\", "/");
            if (
              pathService.extname(full) === ".css" &&
              !pathHasPart(rel, "vendor")
            ) {
              shippedSheets.push(
                (yield* fs.readFileString(full)).replace(COMMENT_RE, ""),
              );
            }
          }
        }

        const onlyNames: Array<string> = [];
        for (const [name, target] of aliases) {
          const re = new RegExp(`(?<![\\w-])${escapeRegex(name)}\\s*:`, "g");
          let count = 0;
          for (const sheet of shippedSheets) {
            count += [...sheet.matchAll(re)].length;
          }
          if (count === 1) onlyNames.push(`${name}: var(${target})`);
        }
        onlyNames.sort();
        expect(onlyNames).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });

  it("directPaperReads allows --lf-ground resets and rejects direct --lf-paper reads", () => {
    const goodCss = `
    @scope (lf-demo) {
      .canvas {
        --lf-ground: var(--lf-paper);
        background: var(--lf-ground);
      }
      .split::backdrop {
        --lf-ground: light-dark(var(--lf-field), var(--lf-paper));
        background: var(--lf-ground);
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
        "--lf-ground": "var(--lf-paper)",
        backgroundColor: "var(--lf-ground)",
      },
    };
    el.style.setProperty("--lf-ground", "var(--lf-paper)");
    const sheet = \`.x { --lf-ground: var(--lf-paper); background: var(--lf-ground); }\`;
    // backgroundColor: "var(--lf-paper)",
    `;
    expect(directPaperReads(goodTs, ".ts")).toEqual([]);

    const badTs = `
    const theme = { ".cm-gutters": { backgroundColor: "var(--lf-paper)" } };
    el.style.setProperty("--lf-bg", "var(--lf-paper)");
    const sheet = \`.x { --lf-ground: var(--lf-card); background: var(--lf-paper); }\`;
    `;
    expect(directPaperReads(badTs, ".ts")).toHaveLength(3);
  });

  it("ensures bundled widget packages read --lf-paper only through --lf-ground resets", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const packagesDir = pathService.join(rootDir, "packages");

        const widgetSources = (yield* listSources([packagesDir])).filter(
          (source) => pathService.basename(source) !== "theme.css",
        );

        const groundResets = new Set<string>();
        const direct: Array<string> = [];
        for (const source of widgetSources) {
          const rel = pathService.relative(rootDir, source).replaceAll("\\", "/");
          const stripped = yield* readCode(source);
          if (new RegExp(PAPER_TOKEN_RE.source).test(stripped)) {
            groundResets.add(rel);
          }
          const raw = yield* fs.readFileString(source);
          for (const read of directPaperReads(raw, pathService.extname(source))) {
            direct.push(`${rel}: ${read}`);
          }
        }

        for (const expected of [
          "packages/default/styles/sample.css",
          "packages/file-editor/defaults.css",
          "packages/file-editor/widgets/editor.ts",
        ]) {
          expect(groundResets.has(expected)).toBe(true);
        }

        direct.sort();
        expect(direct).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
    );
  });
});
