import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import browserRegistry from "../../browser/registry.json";
import { readShipped } from "../platform/shipped-js";
import { servedNames } from "../platform/ts-names";
import { pluginRoot } from "../storage/files";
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

        const utf8 = new TextDecoder();
        for (const base of roots) {
          const isPackages = base.endsWith("packages");
          const rawRels = yield* fs.glob("**/*.{css,js,ts}", { root: base });
          const rels = servedNames(
            rawRels.filter(
              (rel) =>
                !(rel.endsWith(".ts") && isVendorPath(rel)) &&
                !(!isPackages && rel.startsWith("types/")) &&
                !(isPackages && /^[^/]+\/scripts\//.test(rel)),
            ),
          ).sort();
          for (const rel of rels) {
            const fullPath = pathService.join(base, rel);
            const text = utf8.decode(yield* readShipped(fullPath));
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

  it.live(
    "verifies the series palette clears WCAG contrast, OKLab separation, and protan/deutan CVD floors",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const root = yield* pluginRoot();
        const theme = yield* fs.readFileString(
          pathService.join(root, "browser", "styles", "tokens.css"),
        );
        const look = yield* fs.readFileString(
          pathService.join(root, "packages", "reading", "theme.css"),
        );
        const declared = browserRegistry.$series.steps;

        const cvd = {
          protan: [
            [0.152286, 1.052583, -0.204868],
            [0.114503, 0.786281, 0.099216],
            [-0.003882, -0.048116, 1.051998],
          ],
          deutan: [
            [0.367322, 0.860646, -0.227968],
            [0.280085, 0.672501, 0.047413],
            [-0.01182, 0.04294, 0.968881],
          ],
        } as const;
        const linear = (hex: string): readonly [number, number, number] => {
          const ch = (i: number) => {
            const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          };
          return [ch(1), ch(3), ch(5)];
        };
        const oklab = ([r, g, b]: readonly [number, number, number]): readonly [
          number,
          number,
          number,
        ] => {
          const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
          const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
          const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
          return [
            0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
          ];
        };
        const contrast = (a: string, b: string): number => {
          const lum = (hex: string) => {
            const [r, g, bl] = linear(hex);
            return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
          };
          const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
          return (hi! + 0.05) / (lo! + 0.05);
        };
        const apart = (a: string, b: string, vision?: "protan" | "deutan"): number => {
          const seen = (hex: string) => {
            const rgb = linear(hex);
            if (vision === undefined) return oklab(rgb);
            const m = cvd[vision];
            return oklab([
              m[0][0] * rgb[0] + m[0][1] * rgb[1] + m[0][2] * rgb[2],
              m[1][0] * rgb[0] + m[1][1] * rgb[1] + m[1][2] * rgb[2],
              m[2][0] * rgb[0] + m[2][1] * rgb[1] + m[2][2] * rgb[2],
            ]);
          };
          const p = seen(a);
          const q = seen(b);
          return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 100;
        };
        const pairRe = /light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)/;
        const palette = (half: 0 | 1) => {
          const steps = new Map<number, string>();
          for (const m of theme.matchAll(
            new RegExp(`--lf-series-(\\d+):\\s*${pairRe.source}`, "g"),
          )) {
            steps.set(Number(m[1]), half === 0 ? m[2]! : m[3]!);
          }
          const paperMatch = look.match(new RegExp(`--lf-paper:\\s*${pairRe.source}`));
          assert.isNotNull(paperMatch);
          assert.isAbove(steps.size, 0);
          return {
            steps: Array.from({ length: steps.size }, (_, i) => steps.get(i + 1)!),
            paper: half === 0 ? paperMatch![1]! : paperMatch![2]!,
          };
        };

        for (const [scheme, half] of [
          ["light", 0],
          ["dark", 1],
        ] as const) {
          const { steps, paper } = palette(half);
          assert.strictEqual(steps.length, declared, scheme);
          const faint = steps.filter((c) => contrast(c, paper) < 3.0);
          assert.deepStrictEqual(faint, [], `${scheme}: under 3:1 against ${paper}`);
          let minBlind = Infinity;
          let minSeen = Infinity;
          for (let i = 0; i < steps.length; i++) {
            for (let j = i + 1; j < steps.length; j++) {
              const a = steps[i]!;
              const b = steps[j]!;
              minBlind = Math.min(
                minBlind,
                apart(a, b, "protan"),
                apart(a, b, "deutan"),
              );
              minSeen = Math.min(minSeen, apart(a, b));
            }
          }
          assert.isAtLeast(minBlind, 8.0, `${scheme}: dichromat distance ${minBlind}`);
          assert.isAtLeast(minSeen, 15.0, `${scheme}: normal distance ${minSeen}`);
        }
      }).pipe(Effect.provide(BunServices.layer)),
  );
});
