import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { pluginRoot, statIfExists } from "../storage/files";
import {
  collectSetProperties,
  extractCssSetProperties,
  extractJsSetProperties,
  hasProperty,
  unguardedReads,
} from "./styles";
import { isVendorPath } from "./urls";

describe("source/styles", () => {
  it.live(
    "every unguarded var(--name) read in browser/ and bundled packages/ is set somewhere",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const roots = [
          pathService.join(root, "browser"),
          pathService.join(root, "packages"),
        ];

        const sources: Array<{
          readonly kind: "css" | "js";
          readonly rel: string;
          readonly text: string;
          readonly includePrefixes: boolean;
        }> = [];

        for (const base of roots) {
          const isPackages = base.endsWith("packages");
          const rels = (yield* fs.glob("**/*.{css,js}", { root: base })).sort();
          for (const rel of rels) {
            const fullPath = pathService.join(base, rel);
            if ((yield* statIfExists(fullPath))?.type !== "File") continue;
            const text = yield* fs.readFileString(fullPath);
            sources.push({
              kind: rel.endsWith(".css") ? "css" : "js",
              rel: pathService.relative(root, fullPath),
              text,
              includePrefixes: isPackages,
            });
          }
        }

        assert.isAbove(sources.length, 20);
        const browserProps = collectSetProperties(
          sources.filter((s) => !s.includePrefixes),
          false,
        );
        const packageProps = collectSetProperties(
          sources.filter((s) => s.includePrefixes),
          true,
        );
        const isSet = (name: string) =>
          hasProperty(browserProps, name) || hasProperty(packageProps, name);

        const unset: Array<string> = [];
        for (const src of sources) {
          if (src.kind !== "css" || isVendorPath(src.rel)) continue;
          for (const { name, row } of unguardedReads(src.text, isSet)) {
            unset.push(`${src.rel}:${row} reads ${name}`);
          }
        }
        assert.deepStrictEqual(unset, []);
      }).pipe(Effect.provide(BunServices.layer)),
  );

  it("extracts real CSS and JS custom property sets while ignoring comments, reads, and CLI flags", () => {
    const cssProps = extractCssSetProperties(`
      /* --from-comment: 1px; @property --comment-prop {} */
      @supports (--from-supports: 1px) {
        :root { --declared: 4px; }
      }
      @property --registered { syntax: "<length>"; inherits: false; initial-value: 0px; }
    `);
    assert.deepStrictEqual(cssProps, new Set(["--declared", "--registered"]));

    const jsProps = extractJsSetProperties(
      `
      // --js-comment: 1px; setProperty("--in-comment", "1")
      const HEAD = "--lf-layout-head-h";
      const pairs = [["--anchor-width", "120px"]];
      el.style.setProperty("--direct", "1px");
      getComputedStyle(el).getPropertyValue("--only-read");
      h.div.style({ "--obj-key": "10px" }).attr("style", \`--inline-css: 2px; --pref-\${side}: 0\`);
    `,
      true,
    );
    assert.deepStrictEqual(
      jsProps.names,
      new Set([
        "--anchor-width",
        "--direct",
        "--inline-css",
        "--lf-layout-head-h",
        "--obj-key",
      ]),
    );
    assert.deepStrictEqual(jsProps.prefixes, ["--pref-"]);
    assert.isFalse(jsProps.names.has("--only-read"));
    assert.isFalse(jsProps.names.has("--js-comment"));
    assert.isFalse(jsProps.names.has("--in-comment"));

    // Runtime mode (includePrefixes = false) ignores dynamic anchor-name templates like `--lf-a${id}`.
    const runtimeJs = extractJsSetProperties(
      "const next = () => `--lf-a${++n}`;",
      false,
    );
    assert.deepStrictEqual(runtimeJs.prefixes, []);
  });

  it("reports unguarded var() reads respecting fallbacks, set primaries, and @supports preludes", () => {
    const sheet = [
      "lf-note-box {",
      "  color: var(--muted);",
      "  background: var(--lf-ground);",
      "  border-color: var(--absent, currentColor);",
      "  --own: 1px;",
      "  border-width: var(--own);",
      "  outline-color: var( --muted );",
      "}",
      "@supports (color: var(--probe)) {",
      "  lf-note-box { color: var(--muted); }",
      "}",
      "p { --present: green; color: var(--present, var(--missing)); }",
      "p { color: var(--absent, var(--muted)); }",
    ].join("\n");

    const defined = collectSetProperties([
      { kind: "css", text: ":root { --lf-ground: white; }" },
      { kind: "css", text: sheet },
    ]);
    const reads = unguardedReads(sheet, (name) => hasProperty(defined, name));
    assert.deepStrictEqual(reads, [
      { name: "--muted", row: 2 },
      { name: "--muted", row: 7 },
      { name: "--muted", row: 10 },
      { name: "--muted", row: 13 },
    ]);
  });
});
