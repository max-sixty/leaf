#!/usr/bin/env bun
/**
 * Build the packages Leaf publishes to npm, each from its directory under `libraries/`,
 * into `dist/npm/<package name>/`. Once a raised version in a package's `package.json`
 * lands on main, `.github/workflows/publish-npm.yaml` submits that directory to npm, where
 * the maintainer approves it. Nothing else in Leaf reads the output, and Leaf itself runs
 * the same modules from source.
 *
 * A package's `index.ts` imports the runtime by the addresses a page does. The build
 * bundles what it reaches, `/vendor/` bundles included, since some are adapted
 * (`build/vendor.ts`). It leaves out CodeMirror, which has to be the one copy that the
 * app's other extensions use, so the package runs on CodeMirror as published, without
 * Leaf's adaptations.
 *
 * A published module works outside a Leaf page, so the build refuses a runtime module
 * that could know of one: it admits the Markdown editor's own and the runtime's
 * stateless ones, `shared/` and `lib/` (browser/runtime/AGENTS.md, "The public library").
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "lightningcss";
import { isolatedDeclarationSync } from "rolldown/experimental";
import {
  documentStyles,
  markdownStyles,
} from "../browser/runtime/annotations/composing/markdown-editor-styles.ts";
import { build } from "./esbuild.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(root, "libraries");
const runtime = path.join(root, "browser/runtime");
const ADMITTED =
  /^(?:(?:shared|lib)\/|annotations\/composing\/(?:markdown-editor|field-editor-)[^/]*$)/;
/** Chromium 120, Firefox 128 and Safari 17.4, as `lightningcss` writes versions. */
const BROWSERS = {
  chrome: 120 << 16,
  firefox: 128 << 16,
  safari: (17 << 16) | (4 << 8),
};

/** A package's stylesheet: its own `style.css`, then the rules Leaf's field shares with it,
 * in the scope the package's class makes. */
const styles: Readonly<Record<string, (own: string) => string>> = {
  "markdown-editor": (own) =>
    `${own}\n.cm-editor.lf-markdown {\n${markdownStyles}\n${documentStyles}\n}\n`,
};

/** Build the package in `libraries/<directory>` into `out/<its name>`. Answers where,
 * and the packages it imports. */
export async function buildPackage(
  directory: string,
  out: string,
): Promise<{ to: string; needs: string[] }> {
  const from = path.join(source, directory);
  const read = (file: string) => readFile(path.join(from, file), "utf8");
  const { name } = JSON.parse(await read("package.json")) as { name: string };
  const to = path.join(out, name);
  await rm(to, { recursive: true, force: true });
  await mkdir(to, { recursive: true });

  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: [path.join(from, "index.ts")],
    outdir: to,
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2022",
    external: ["@codemirror/*"],
    metafile: true,
    chunkNames: "[name]-[hash]",
    // The addresses a page serves the runtime at. CodeMirror's names the list of what
    // Leaf's bundle of it holds, which imports the published packages.
    tsconfigRaw: {
      compilerOptions: {
        paths: {
          "/vendor/codemirror.esm.js": ["./build/entries/codemirror/entry.mjs"],
          "/vendor/*": ["./browser/vendor/*"],
          "/runtime/*": ["./browser/runtime/*"],
        },
      },
    },
  });
  const inputs = Object.keys(metafile.inputs);
  for (const input of inputs) {
    const module = path.relative(runtime, path.join(root, input));
    if (!module.startsWith("..") && !ADMITTED.test(module))
      throw new Error(
        `libraries/${directory} reaches ${input}, which can know of a Leaf page. Pass it what the page knows as an option.`,
      );
  }

  const index = isolatedDeclarationSync("index.ts", await read("index.ts"));
  if (index.errors.length) throw new Error(index.errors.map(String).join("\n"));
  await writeFile(path.join(to, "index.d.ts"), index.code);

  const style = styles[directory];
  if (style) {
    const { code } = transform({
      filename: `libraries/${directory}/style.css`,
      code: Buffer.from(style(await read("style.css"))),
      targets: BROWSERS,
    });
    await writeFile(path.join(to, "style.css"), code);
    // TypeScript refuses an import that no declaration describes, a stylesheet's included.
    await writeFile(path.join(to, "style.css.d.ts"), "export {};\n");
  }

  // Each vendored bundle states the licenses of what it holds beside it.
  const notices = inputs
    .filter((input) => input.startsWith("browser/vendor/"))
    .map((input) => path.join(root, input.replace(/\.esm\.js$/, ".LICENSES.txt")));
  if (notices.length)
    await writeFile(
      path.join(to, "THIRD-PARTY-LICENSES.txt"),
      (await Promise.all(notices.sort().map((file) => readFile(file, "utf8")))).join(
        "\n",
      ),
    );
  await writeFile(path.join(to, "LICENSE"), await readFile(path.join(root, "LICENSE")));
  for (const file of await readdir(from))
    if (file === "package.json" || file.endsWith(".md"))
      await writeFile(path.join(to, file), await read(file));
  const imports = Object.values(metafile.outputs).flatMap((output) => output.imports);
  const needs = imports.filter((found) => found.external).map((found) => found.path);
  return { to, needs: [...new Set(needs)].sort() };
}

if (import.meta.main)
  for (const directory of await readdir(source))
    if (existsSync(path.join(source, directory, "package.json"))) {
      const { to } = await buildPackage(directory, path.join(root, "dist/npm"));
      console.log(path.relative(root, to));
    }
