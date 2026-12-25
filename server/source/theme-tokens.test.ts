/** Cross-file `$public-styling` boundary, stale-doc, alias, and `--lf-paper` contracts. */
import { BunServices } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import kernelRegistry from "../../browser/runtime/kernel-registry.json";
import { pluginRoot, statIfExists } from "../storage/files";
import { cssDeclarations, parseStylesheet, serializeComponentValues } from "./css";
import { leafIdioms } from "./registry";
import { isVendorPath } from "./urls";

const NAME_RE = /(?<![\w-])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w-])/g;
const CLASS_SOURCE = "(?<![\\w/-])lf-[a-z0-9]+(?:-[a-z0-9]+)*(?![\\w-])";
const CLASS_RE = new RegExp(CLASS_SOURCE, "g");
const SHEET_CLASS_RE = new RegExp(`\\.(${CLASS_SOURCE})`, "g");
const CODE_COMMENT_RE = /\/\*[\s\S]*?\*\/|(?<![:"'`])\/\/[^\n]*/g;
const COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const DECLARED_RE = /(?<![\w-])(--[A-Za-z0-9_-]+)\s*:|@property\s+(--[A-Za-z0-9_-]+)/g;
const PAPER_TOKEN_RE = /(?<![\w-])--lf-paper(?![\w-])/g;
const GROUND_PAPER_JS_RE =
  /["']--lf-ground["']\s*:\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]|\.setProperty\(\s*["']--lf-ground["']\s*,\s*["'`][^"'`;]*--lf-paper[^"'`;]*["'`]|(?<![\w-])--lf-ground\s*:\s*[^;{}"'`]*--lf-paper/g;

const globFiles = Effect.fnUntraced(function* (
  roots: ReadonlyArray<string>,
  pattern: string,
  options?: { readonly excludeVendorAndDts?: boolean },
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const exclude = options?.excludeVendorAndDts ?? false;
  const out: Array<string> = [];
  for (const root of roots) {
    for (const rel of (yield* fs.glob(pattern, { root })).sort()) {
      const normalized = rel.replaceAll("\\", "/");
      if (exclude && (isVendorPath(normalized) || normalized.endsWith(".d.ts"))) {
        continue;
      }
      const full = pathService.join(root, rel);
      if ((yield* statIfExists(full))?.type === "File") out.push(full);
    }
  }
  return out;
});

const readCode = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const text = yield* fs.readFileString(filePath);
  return pathService.extname(filePath) === ".py"
    ? text
    : text.replace(CODE_COMMENT_RE, "");
});

const declaredNames = (text: string): Set<string> => {
  const names = new Set<string>();
  for (const match of text.replace(COMMENT_RE, "").matchAll(DECLARED_RE)) {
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

const publicStyling = () => ({
  properties: new Set(kernelRegistry["$public-styling"].properties),
  classes: new Set(kernelRegistry["$public-styling"].classes),
});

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
          const own = declaredNames(text);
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
    "ensures bundled packages name only $public-styling tokens or kernel idiom classes",
    () =>
      Effect.gen(function* () {
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const packagesDir = pathService.join(rootDir, "packages");

        const { properties, classes } = yield* leafNames(rootDir);
        expect(
          properties.has("--lf-ink") &&
            properties.has("--lf-top") &&
            classes.has("lf-ui") &&
            classes.has("lf-rows"),
          "this reading has stopped finding Leaf's own names",
        ).toBe(true);

        const { properties: publicProps, classes: publicCls } = publicStyling();
        const allowedClasses = new Set([...publicCls, ...idiomClasses()]);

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
          for (const name of names) leaned.push([rel, name]);
        }

        expect(
          new Set(leaned.map(([, name]) => name)).size,
          "this reading has stopped finding what the packages read",
        ).toBeGreaterThan(100);

        const privateNames = leaned
          .filter(([, name]) => !publicProps.has(name) && !allowedClasses.has(name))
          .map(([where, name]) => `${where}: ${name}`)
          .sort();
        expect(
          privateNames,
          "these name a property or class of Leaf's not declared in $public-styling " +
            "(browser/runtime/kernel-registry.json) or browser/registry.json idioms. The " +
            "public interface stays small, so first take the name out of the package: move " +
            "a token only this package reads into the package, or write the value from " +
            "declared tokens or with a declared class or role. Add the name to " +
            "$public-styling only where several packages read it, a theme chooses it, or " +
            "it states a fact about the box that a sheet can't get another way:\n  " +
            privateNames.join("\n  "),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "verifies every $public-styling name is used by Leaf and does not duplicate idioms",
    () =>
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

        expect(
          unusedProps,
          `$public-styling.properties lists properties Leaf never uses: ${JSON.stringify(unusedProps)}`,
        ).toEqual([]);
        expect(
          unusedClasses,
          `$public-styling.classes lists classes no Leaf sheet styles: ${JSON.stringify(unusedClasses)}`,
        ).toEqual([]);
        expect(
          duplicateIdioms,
          `$public-styling.classes duplicates browser/registry.json idioms: ${JSON.stringify(duplicateIdioms)}`,
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it.live(
    "verifies every --lf- token cited in skills/leaf docs is in $public-styling.properties",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();

        const { properties: publicProps } = publicStyling();
        const skillDocs = [
          pathService.join(rootDir, "skills", "leaf", "SKILL.md"),
          ...(yield* globFiles(
            [pathService.join(rootDir, "skills", "leaf", "references")],
            "*.md",
          )),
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
          expect(
            documented.has(core),
            "this reading has stopped finding tokens named in skills/leaf docs",
          ).toBe(true);
        }

        const stale = [...documented].filter((name) => !publicProps.has(name)).sort();
        expect(
          stale,
          `the references name properties not in $public-styling.properties: ${JSON.stringify(stale)}`,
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

      const tokensText = (yield* fs.readFileString(
        pathService.join(assetsDir, "styles", "tokens.css"),
      )).replace(COMMENT_RE, "");
      const aliases: Array<readonly [string, string]> = [];
      for (const match of tokensText.matchAll(
        /(?<![\w-])(--lf-[\w-]+)\s*:\s*var\((--lf-[\w-]+)\)\s*;/g,
      )) {
        aliases.push([match[1]!, match[2]!]);
      }
      expect(
        aliases.length,
        "this reading has stopped finding tokens.css's declarations",
      ).toBeGreaterThan(0);

      const shippedSheets: Array<string> = [];
      for (const full of yield* globFiles([assetsDir, packagesDir], "**/*.css", {
        excludeVendorAndDts: true,
      })) {
        shippedSheets.push((yield* fs.readFileString(full)).replace(COMMENT_RE, ""));
      }

      const onlyNames: Array<string> = [];
      for (const [name, target] of aliases) {
        const re = new RegExp(`(?<![\\w-])${name}\\s*:`, "g");
        let count = 0;
        for (const sheet of shippedSheets) {
          count += [...sheet.matchAll(re)].length;
        }
        if (count === 1) onlyNames.push(`${name}: var(${target})`);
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

  it.live(
    "ensures bundled widget packages read --lf-paper only through --lf-ground resets",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const rootDir = yield* pluginRoot();
        const packagesDir = pathService.join(rootDir, "packages");

        const widgetSources = (yield* globFiles([packagesDir], "**/*.{css,js,ts,py}", {
          excludeVendorAndDts: true,
        })).filter((source) => pathService.basename(source) !== "theme.css");

        const groundResets = new Set<string>();
        const direct: Array<string> = [];
        for (const source of widgetSources) {
          const rel = pathService.relative(rootDir, source).replaceAll("\\", "/");
          if (new RegExp(PAPER_TOKEN_RE.source).test(yield* readCode(source))) {
            groundResets.add(rel);
          }
          for (const read of directPaperReads(
            yield* fs.readFileString(source),
            pathService.extname(source),
          )) {
            direct.push(`${rel}: ${read}`);
          }
        }

        for (const expected of [
          "packages/default/styles/sample.css",
          "packages/file-editor/defaults.css",
          "packages/file-editor/widgets/editor.ts",
        ]) {
          expect(
            groundResets.has(expected),
            "this reading has stopped finding bundled package `--lf-ground` resets",
          ).toBe(true);
        }

        direct.sort();
        expect(
          direct,
          "bundled widget packages read `--lf-paper` only as the value of `--lf-ground` " +
            "(`--lf-ground: var(--lf-paper); background: var(--lf-ground)`):\n  " +
            direct.join("\n  "),
        ).toEqual([]);
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
