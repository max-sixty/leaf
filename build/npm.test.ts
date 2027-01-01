/** What an app that installs one of Leaf's npm packages needs of it. */
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { parseSync } from "oxc-parser";
import { buildPackage } from "./npm.ts";

interface Manifest {
  readonly exports: Readonly<Record<string, string | Readonly<Record<string, string>>>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

for (const directory of ["markdown-editor", "screenshot-difference"])
  test(`npm/${directory} holds every file it names, and imports only what it declares`, async () => {
    const scratch = await mkdtemp(path.join(tmpdir(), "leaf-npm-"));
    try {
      const built = await buildPackage(directory, scratch);
      const files = await readdir(built);
      const manifest = JSON.parse(
        await readFile(path.join(built, "package.json"), "utf8"),
      ) as Manifest;
      for (const entry of Object.values(manifest.exports))
        for (const file of typeof entry === "string" ? [entry] : Object.values(entry))
          assert.ok(files.includes(path.basename(file)), file);

      const needs = new Set<string>();
      for (const file of files.filter((name) => name.endsWith(".js"))) {
        const { module } = parseSync(
          file,
          await readFile(path.join(built, file), "utf8"),
        );
        for (const { moduleRequest } of module.staticImports)
          if (!moduleRequest.value.startsWith("./")) needs.add(moduleRequest.value);
      }
      assert.deepEqual(
        [...needs].sort(),
        Object.keys(manifest.peerDependencies ?? {}).sort(),
      );
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

test("the Markdown editor's sheet sets every token its rules read", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "leaf-npm-"));
  try {
    const built = await buildPackage("markdown-editor", scratch);
    const css = await readFile(path.join(built, "style.css"), "utf8");
    const set = new Set(
      [...css.matchAll(/^\s*(--lf-[\w-]+):/gm)].map(([, name]) => name),
    );
    // The editor sets the first two on its lines and tables. Without the third, a table
    // keeps the font around it.
    for (const name of ["--lf-code-hang", "--lf-table-columns", "--lf-sans"])
      set.add(name);
    const read = [...css.matchAll(/var\((--lf-[\w-]+)\)/g)].map(([, name]) => name);
    assert.deepEqual(
      [...new Set(read)].filter((name) => !set.has(name)),
      [],
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
