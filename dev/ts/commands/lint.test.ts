/** Repository CSS, JS, and HTML style-block linting (`dev/ts/commands/lint.ts`). */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { useTempDirs } from "../test-helpers.ts";
import { lintRepoFiles } from "./lint.ts";

const makeTempDir = useTempDirs("leaf-lint-test-");

describe("lint", () => {
  it("reports HTML style-block line numbers and JS violations, and accepts clean files", async () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, "examples"), { recursive: true });

    const htmlPath = path.join(root, "examples/demo.html");
    writeFileSync(
      htmlPath,
      "<!doctype html>\n<html>\n<head>\n<style>\nlf-chip:defined { color: red; }\n</style>\n</head>\n</html>\n",
    );
    const badJs = path.join(root, "examples/bad.js");
    writeFileSync(
      badJs,
      "export const bad = (h, items) => h.div.children(...items);\n",
    );
    const okJs = path.join(root, "examples/ok.js");
    writeFileSync(okJs, "export const ok = (h, items) => h.div.children(items);\n");

    const findings = await Effect.runPromise(
      lintRepoFiles(root, [htmlPath, badJs, okJs]).pipe(
        Effect.provide(BunServices.layer),
      ),
    );
    expect(findings.map((f) => f.code)).toEqual([
      "css-no-defined-pseudo",
      "js-children-spread",
    ]);
    expect(findings[0]!.values["line"]).toBe(5);
    expect(findings[0]!.text).toContain("examples/demo.html:5:");
  });

  it("lints the compiled JS beside a TypeScript path", async () => {
    const root = makeTempDir("leaf-lint-compiled-ts-");
    mkdirSync(path.join(root, "tests/in_page"), { recursive: true });

    const inPageTs = path.join(root, "tests/in_page/bad.ts");
    const inPageJs = path.join(root, "tests/in_page/bad.js");
    writeFileSync(inPageTs, "export const x = 1;\n");
    writeFileSync(
      inPageJs,
      "export const bad = (h, items) => h.div.children(...items);\n",
    );

    const findings = await Effect.runPromise(
      lintRepoFiles(root, [inPageTs]).pipe(Effect.provide(BunServices.layer)),
    );
    expect(findings.map((f) => f.code)).toEqual(["js-children-spread"]);
    expect(findings[0]!.text).toContain("tests/in_page/bad.js:1:");
  });

  it("ignores <style> blocks inside HTML comments while checking real style blocks", async () => {
    const root = makeTempDir("leaf-lint-html-comment-");
    mkdirSync(path.join(root, "examples"), { recursive: true });

    const htmlPath = path.join(root, "examples/commented.html");
    writeFileSync(
      htmlPath,
      [
        "<!doctype html>",
        "<html>",
        "<head>",
        "<!-- <style>lf-chip:defined { color: red; }</style> -->",
        "<style>",
        "@media (max-width: 600px) { .a { color: red; } }",
        "</style>",
        "</head>",
        "</html>",
      ].join("\n"),
    );

    const findings = await Effect.runPromise(
      lintRepoFiles(root, [htmlPath]).pipe(Effect.provide(BunServices.layer)),
    );
    expect(findings.map((f) => [f.code, f.values["line"]])).toEqual([
      ["css-responsive-query", 6],
      ["css-responsive-query", 6],
    ]);
  });
});
