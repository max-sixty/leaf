/** What an app that installs one of Leaf's npm packages needs of it. */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { buildPackage } from "./npm.ts";

interface Manifest {
  readonly exports: Readonly<Record<string, string | Readonly<Record<string, string>>>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
}

// Inside the checkout, so that a built package finds CodeMirror as an app's would.
const scratch = fileURLToPath(new URL("../.tmp/", import.meta.url));
await mkdir(scratch, { recursive: true });
const out = await mkdtemp(path.join(scratch, "npm-"));
after(() => rm(out, { recursive: true, force: true }));

for (const directory of ["markdown-editor", "screenshot-difference"])
  test(`libraries/${directory} holds what it names, and loads with what it declares`, async () => {
    const { to, needs } = await buildPackage(directory, out);
    const files = await readdir(to);
    const manifest = JSON.parse(
      await readFile(path.join(to, "package.json"), "utf8"),
    ) as Manifest;
    for (const entry of Object.values(manifest.exports))
      for (const file of typeof entry === "string" ? [entry] : Object.values(entry))
        assert.ok(files.includes(path.basename(file)), file);
    assert.deepEqual(needs, Object.keys(manifest.peerDependencies ?? {}).sort());
    // An app that renders on a server imports it where there is no document.
    assert.equal(typeof document, "undefined");
    await import(path.join(to, "index.js"));
  });

test("the Markdown editor's sheet sets every token its rules read", async () => {
  const { to } = await buildPackage("markdown-editor", out);
  const css = await readFile(path.join(to, "style.css"), "utf8");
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
});
