import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkTypescriptOutputs,
  compile,
  ensureTypescriptOutputs,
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

test("a non-ASCII character inside a type compiles to ASCII spaces under every Node", () => {
  const source = [
    "type Mark = {",
    "  /** Shows ✕ while open. */",
    "  open: boolean;",
    "};",
    'export const close = (mark: "✕") => "✕";',
    "",
  ].join("\n");
  assert.equal(
    compile(source, "browser/runtime/mark.ts"),
    [
      "/* Compiled from mark.ts by build/typescript.mjs; edit that file. */",
      "",
      "",
      "",
      'export const close = (mark     ) => "✕";',
      "",
    ].join("\n"),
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

test("ensureTypescriptOutputs compiles missing and stale outputs but refuses hand-edited .js", async (context) => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-ts-ensure-"));
  context.after(() => rm(scratch, { recursive: true }));
  const at = (name) => path.join(scratch, name);
  const put = async (name, text) => {
    await mkdir(path.dirname(at(name)), { recursive: true });
    await writeFile(at(name), text);
  };
  await put("browser/runtime/one.ts", "export const one: number = 1;\n");
  await mkdir(at("packages"), { recursive: true });

  // Missing .js is compiled automatically.
  await ensureTypescriptOutputs(scratch);
  assert.equal(existsSync(at("browser/runtime/one.js")), true);
  // Clean compiled output passes even when js.mtime > ts.mtime.
  await utimes(at("browser/runtime/one.ts"), 1_700_000_000, 1_700_000_000);
  await utimes(at("browser/runtime/one.js"), 1_700_000_100, 1_700_000_100);
  await ensureTypescriptOutputs(scratch);

  // Editing .ts (newer than .js) recompiles automatically.
  await put("browser/runtime/one.ts", "export const one: number = 2;\n");
  await utimes(at("browser/runtime/one.ts"), 1_700_000_200, 1_700_000_200);
  await ensureTypescriptOutputs(scratch);
  assert.match(await readFile(at("browser/runtime/one.js"), "utf8"), /one\s*=\s*2/);

  // Hand-editing compiled .js after .ts is refused without clobbering.
  const handEdited = `${(await readFile(at("browser/runtime/one.js"), "utf8")).replace("2", "99")}`;
  await writeFile(at("browser/runtime/one.js"), handEdited);
  await utimes(at("browser/runtime/one.ts"), 1_700_000_200, 1_700_000_200);
  await utimes(at("browser/runtime/one.js"), 1_700_000_300, 1_700_000_300);
  await assert.rejects(ensureTypescriptOutputs(scratch), /browser\/runtime\/one\.js/);
  assert.equal(await readFile(at("browser/runtime/one.js"), "utf8"), handEdited);

  // A .js lacking the compiled banner is refused even when .ts is newer.
  await writeFile(at("browser/runtime/one.js"), "export const one = 7;\n");
  await utimes(at("browser/runtime/one.js"), 1_700_000_100, 1_700_000_100);
  await utimes(at("browser/runtime/one.ts"), 1_700_000_400, 1_700_000_400);
  await assert.rejects(ensureTypescriptOutputs(scratch), /browser\/runtime\/one\.js/);

  // Orphaned compiled .js is removed once its .ts is gone.
  await rm(at("browser/runtime/one.js"));
  await ensureTypescriptOutputs(scratch);
  await rm(at("browser/runtime/one.ts"));
  await ensureTypescriptOutputs(scratch);
  assert.equal(existsSync(at("browser/runtime/one.js")), false);
});

test(".gitattributes and .rgignore hide compiled outputs without hiding hand-written JS", () => {
  const tracked = execFileSync(
    "git",
    [
      "ls-files",
      "browser/",
      "packages/",
      "server/",
      "tests/in_page/",
      "tests/fixtures/widgets/",
      "tests/fixtures/packages/",
      "dev/leaf_dev/in_page/",
    ],
    {
      cwd: repoRoot,
      encoding: "utf8",
    },
  )
    .trim()
    .split("\n");
  const isGenerated = (file) =>
    file.startsWith("browser/vendor/") ||
    /^packages\/[^/]+\/vendor\//.test(file) ||
    file.startsWith("server/vendor/") ||
    file.startsWith("browser/styles/vendor/") ||
    file === "browser/runtime/lib/syntax-languages.js" ||
    (/\.(js|py)$/.test(file) &&
      existsSync(path.join(repoRoot, file.replace(/\.(js|py)$/, ".ts"))));
  // The in-page callers `leaf_dev` imports stay searchable (.rgignore).
  const isHidden = (file) => isGenerated(file) && !file.endsWith(".py");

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
  const missedAttr = tracked.filter(
    (file) => isGenerated(file) && attrs.get(file) !== "true",
  );
  assert.deepEqual(missedAttr, []);

  // Git reads the patterns, which it and ripgrep interpret alike: given several
  // directories, `rg --files` applies a parent's ignore file to an arbitrary subset.
  const hidden = new Set(
    execFileSync("git", ["ls-files", "-ci", "--exclude-from=.rgignore"], {
      cwd: repoRoot,
      encoding: "utf8",
    })
      .trim()
      .split("\n"),
  );
  const falseHidden = tracked.filter((file) => !isHidden(file) && hidden.has(file));
  assert.deepEqual(falseHidden, []);
  const missedRg = tracked.filter((file) => isHidden(file) && !hidden.has(file));
  assert.deepEqual(missedRg, []);
});
