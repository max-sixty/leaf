import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  checkTypescriptOutputs,
  compile,
  staleCompiledModules,
  typescriptOutputs,
} from "./typescript.mjs";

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
