import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkTypescriptOutputs,
  compile,
  staleCompiledModules,
  typescriptOutputs,
} from "./typescript.mjs";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("a module compiles to 1:1 line-preserving JavaScript without types, comments kept", () => {
  const source = [
    "/* The module's header. */",
    'import type { Count } from "./count.js";',
    'import { read } from "/runtime/widget-api.js";',
    "",
    "// The total of `counts`.",
    "export function total(counts: readonly Count[]): number {",
    "  return counts.reduce((sum, count) => sum + (count.value as number), 0);",
    "}",
    "",
    "export class Cache<K extends object> {",
    "  #held = new WeakMap<K, number>();",
    "  get(key: K): number | undefined {",
    "    return this.#held.get(key) ?? read(key)!;",
    "  }",
    "}",
    "",
    "export type Trailing = number;",
    "",
  ].join("\n");
  const compiled = compile(source, "browser/runtime/lib/total.ts");
  assert.equal(
    compiled,
    [
      "/* Compiled from total.ts by build/typescript.mjs; edit that file. */ /* The module's header. */",
      "",
      'import { read } from "/runtime/widget-api.js";',
      "",
      "// The total of `counts`.",
      "export function total(counts                  )         {",
      "  return counts.reduce((sum, count) => sum + (count.value          ), 0);",
      "}",
      "",
      "export class Cache                   {",
      "  #held = new WeakMap           ();",
      "  get(key   )                     {",
      "    return this.#held.get(key) ?? read(key) ;",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  // Every executable line stays on its exact 1-based line number from the `.ts` source.
  const sourceLines = source.split("\n");
  const compiledLines = compiled.split("\n");
  for (const snippet of ["export function total(", "export class Cache", "get(key"])
    assert.equal(
      compiledLines.findIndex((line) => line.includes(snippet)),
      sourceLines.findIndex((line) => line.includes(snippet)),
    );
});

test("syntax that doesn't erase is refused", () => {
  assert.throws(() => compile("enum Side { Left }\n", "browser/runtime/side.ts"));
});

test("each module's output stands beside it, and is stale once its module is gone", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-typescript-"));
  context.after(() => rm(scratch, { recursive: true }));
  const put = async (name, text) => {
    await mkdir(path.dirname(path.join(scratch, name)), { recursive: true });
    await writeFile(path.join(scratch, name), text);
  };
  await put("browser/runtime/one.ts", "export const one: number = 1;\n");
  await put("browser/types/declared.d.ts", "export type Declared = 1;\n");
  await put("packages/demo/widgets/lf-demo.js", "export const handWritten = 1;\n");
  const outputs = await typescriptOutputs(scratch);
  assert.deepEqual([...outputs.keys()], ["browser/runtime/one.js"]);
  await assert.rejects(checkTypescriptOutputs(scratch), /browser\/runtime\/one\.js/);
  for (const [name, bytes] of outputs) await put(name, bytes);
  assert.deepEqual(await staleCompiledModules(outputs, scratch), []);
  await checkTypescriptOutputs(scratch);
  await rm(path.join(scratch, "browser/runtime/one.ts"));
  const left = await typescriptOutputs(scratch);
  assert.deepEqual(await staleCompiledModules(left, scratch), [
    "browser/runtime/one.js",
  ]);
  await assert.rejects(checkTypescriptOutputs(scratch), /browser\/runtime\/one\.js/);
});

test(".gitattributes and .rgignore hide compiled outputs without hiding hand-written JS", () => {
  const tracked = execFileSync("git", ["ls-files", "browser/", "packages/"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  const isGenerated = (file) =>
    file.startsWith("browser/vendor/") ||
    /^packages\/[^/]+\/vendor\//.test(file) ||
    file.startsWith("browser/styles/vendor/") ||
    file === "browser/runtime/panel-row.html" ||
    file === "browser/runtime/lib/syntax-languages.js" ||
    (file.endsWith(".js") &&
      existsSync(path.join(repoRoot, `${file.slice(0, -3)}.ts`)));

  const attrLines = execFileSync(
    "git",
    ["check-attr", "linguist-generated", "--stdin"],
    { cwd: repoRoot, input: `${tracked.join("\n")}\n`, encoding: "utf8" },
  )
    .trim()
    .split("\n");
  const attrs = new Map(
    attrLines.map((line) => {
      const i = line.lastIndexOf(": linguist-generated: ");
      return [line.slice(0, i), line.slice(i + ": linguist-generated: ".length)];
    }),
  );

  const falseAttr = tracked.filter(
    (file) => !isGenerated(file) && attrs.get(file) === "true",
  );
  assert.deepEqual(falseAttr, []);
  const shouldHide = (file) =>
    /^packages\/[^/]+\/widgets\/[^/]+\.js$/.test(file) ||
    file === "browser/runtime/bootstrap.js" ||
    file === "browser/runtime/panel-row.html" ||
    file.startsWith("browser/vendor/");
  const missedAttr = tracked.filter(
    (file) => shouldHide(file) && attrs.get(file) !== "true",
  );
  assert.deepEqual(missedAttr, []);

  const rgProbe = spawnSync("rg", ["--files", "browser/", "packages/"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  if (rgProbe.status === 0) {
    const visible = new Set(rgProbe.stdout.trim().split("\n"));
    const falseHidden = tracked.filter(
      (file) => !isGenerated(file) && !visible.has(file),
    );
    assert.deepEqual(falseHidden, []);
    const missedRg = tracked.filter((file) => shouldHide(file) && visible.has(file));
    assert.deepEqual(missedRg, []);
  }
});
