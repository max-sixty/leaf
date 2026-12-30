/** Plugin manifest safety, browser owner-index exports, README asset pin, and Markdown section citations. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import MarkdownIt from "markdown-it";
import { parseSync } from "oxc-parser";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ASSETS = join(ROOT, "browser");
const utf8Strict = new TextDecoder("utf-8", { fatal: true });
const md = new MarkdownIt();

type MarkdownToken = ReturnType<typeof md.parse>[number];

interface DocReading {
  readonly words: string;
  readonly sections: readonly string[];
}

function exportedNames(filePath: string): Set<string> {
  const sourcePath =
    statSync(filePath, { throwIfNoEntry: false })?.isFile() || !filePath.endsWith(".js")
      ? filePath
      : `${filePath.slice(0, -3)}.ts`;
  const parsed = parseSync(sourcePath, readFileSync(sourcePath, "utf8"), {
    sourceType: "module",
  });
  const firstError = parsed.errors[0];
  if (firstError) {
    throw new Error(`${sourcePath}: ${firstError.message}`);
  }
  return new Set(
    parsed.module.staticExports.flatMap((exp) =>
      exp.entries
        .map((entry) => entry.exportName.name)
        .filter((name): name is string => Boolean(name) && name !== "default"),
    ),
  );
}

function shippedPayloadFiles(): Map<string, string> {
  const listed = execFileSync(
    "git",
    ["-C", ROOT, "ls-files", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  const payload = new Map<string, string>();
  for (const rel of listed.split("\n")) {
    if (!rel) continue;
    const full = join(ROOT, rel);
    try {
      if (statSync(full).isFile()) payload.set(rel, full);
    } catch {
      // Skip deleted or broken-symlink entries.
    }
  }
  return payload;
}

// A citation names a Markdown file, as a path or a file name, and the section's words in
// double quotes after a comma: `tests/AGENTS.md`, "Races".
const CITATION =
  /(?<![\w./-])((?:[\w.-]+\/)*[\w.-]+\.md)`?(?:'s)?,\s*\\?"([^"\n]{2,160}?)\\?"/g;
const CITED = /\.md`?(?:'s)?,/;
// A citation wraps where its sentence does, in prose or behind a comment's marker, and in
// Python across two adjacent string literals. A path wraps after one of its slashes.
const LITERALS_JOINED = /(['"])[ \t]*\n[ \t]*\1/g;
const WRAP = String.raw`[ \t]*\n[ \t]*(?:#+|\/\/+|\*|--|;+|>)?[ \t]*`;
const PATH_WRAP = new RegExp(`/${WRAP}`, "g");
const LINE_WRAP = new RegExp(WRAP, "g");
// A quotation this long cites a sentence it quotes, wherever the sentence stands.
const SENTENCE_WORDS = 6;

function words(text: string): string {
  return text
    .replace(/[`*_\\]/g, "")
    .replaceAll("’", "'")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function inlineText(tokens: readonly MarkdownToken[] | null | undefined): string {
  let out = "";
  for (const token of tokens ?? []) {
    if (token.type === "softbreak" || token.type === "hardbreak") out += " ";
    else if (token.content) out += token.content;
  }
  return out;
}

// A section's name: a heading, or the bold words that open a paragraph or list rule,
// as `- **Controls stay where the user aims.**` does.
function reading(text: string): DocReading {
  const sections: string[] = [];
  const tokens = md.parse(text, {});
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === "heading_open") {
      const inline = tokens[i + 1];
      if (inline?.type === "inline") {
        sections.push(
          words(inlineText(inline.children))
            .trim()
            .replace(/[.:]+$/, ""),
        );
      }
    } else if (token.type === "paragraph_open") {
      const children = tokens[i + 1]?.children ?? [];
      const first = children.findIndex(
        (child) => !(child.type === "text" && child.content === ""),
      );
      if (first !== -1 && children[first]?.type === "strong_open") {
        const close = children.findIndex(
          (child, index) => index > first && child.type === "strong_close",
        );
        const raw = words(
          inlineText(children.slice(first + 1, close === -1 ? undefined : close)),
        )
          .trim()
          .replace(/[.:]+$/, "");
        if (raw) sections.push(raw);
      }
    }
  }
  return { words: words(text), sections };
}

function holds(doc: DocReading, quoted: string): boolean {
  const normalized = words(quoted).trim();
  if (normalized.split(" ").filter(Boolean).length >= SENTENCE_WORDS) {
    return doc.words.includes(normalized);
  }
  return doc.sections.some((section) => section.startsWith(normalized));
}

test("the plugin lists no packages for a harness to install", () => {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.ok(
    !Object.hasOwn(manifest, "dependencies"),
    "package.json must not declare runtime dependencies (use devDependencies instead)",
  );
});

test("each owner in the question index is exported by its module", () => {
  const text = readFileSync(join(ASSETS, "runtime", "owners.md"), "utf8");
  const tokens = md.parse(text, {});
  let foundHeading = false;
  let inSection = false;
  let inTbody = false;
  let col = 0;
  const owned: Array<[string, string[]]> = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.type === "heading_open" && token.tag === "h2") {
      const heading = inlineText(tokens[i + 1]?.children).trim();
      if (heading === "One answer for each question") {
        foundHeading = true;
        inSection = true;
        continue;
      }
      if (inSection) break;
    }
    if (!inSection) continue;
    if (token.type === "tbody_open") inTbody = true;
    else if (token.type === "tbody_close") inTbody = false;
    else if (inTbody && token.type === "tr_open") col = 0;
    else if (inTbody && token.type === "td_open") {
      col += 1;
      if (col === 2) {
        const names = (tokens[i + 1]?.children ?? [])
          .filter((child) => child.type === "code_inline")
          .map((child) => child.content.split("(")[0] ?? "");
        const first = names[0];
        if (first?.endsWith(".js")) {
          owned.push([first, names.slice(1)]);
        }
      }
    }
  }
  assert.ok(foundHeading, "owners.md is missing the question index");
  assert.ok(owned.length > 0, "the question index lists no owners");

  const exportedByModule = new Map<string, Set<string>>();
  for (const [mod] of owned) {
    if (!exportedByModule.has(mod)) {
      exportedByModule.set(mod, exportedNames(join(ASSETS, "runtime", mod)));
    }
  }

  const missing: string[] = [];
  for (const [mod, names] of owned) {
    const exportsSet = exportedByModule.get(mod);
    assert.ok(exportsSet);
    for (const name of names) {
      if (!name.startsWith("$") && !exportsSet.has(name)) {
        missing.push(`${mod} ${name}`);
      }
    }
  }
  assert.deepEqual(
    missing,
    [],
    `the question index names owners its modules don't export: ${JSON.stringify(missing)}`,
  );
});

function pinnedAssetsDir(revision: string): string {
  const cacheRoot = process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache");
  const cached = join(cacheRoot, "leaf-dev", "leaf-assets", revision);
  if (statSync(cached, { throwIfNoEntry: false })?.isDirectory()) return cached;
  return execFileSync(
    "bun",
    [
      "--no-install",
      "--no-env-file",
      "--config=/dev/null",
      `--tsconfig-override=${join(ROOT, "dev/tsconfig.json")}`,
      "-e",
      'import { BunServices } from "@effect/platform-bun"; import { Effect, Layer } from "effect"; import { FileLock } from "./server/platform/file-lock.ts"; import { pinnedAssets } from "./dev/ts/lib/leaf-assets.ts"; process.stdout.write(await Effect.runPromise(pinnedAssets().pipe(Effect.provide(Layer.merge(BunServices.layer, FileLock.layer)))));',
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${join(homedir(), ".bun", "bin")}${delimiter}${process.env["PATH"] ?? ""}`,
      },
    },
  ).trim();
}

test("the README draws its images from the pinned assets", () => {
  const { repository, revision } = JSON.parse(
    readFileSync(join(ROOT, ".config/leaf-assets.json"), "utf8"),
  ) as { repository: string; revision: string };
  const prefix = `https://raw.githubusercontent.com/${repository}/`;
  const [, ...refs] = readFileSync(join(ROOT, "README.md"), "utf8").split(prefix);
  assert.ok(refs.length > 0, "the README draws no image from the asset repository");
  const paths: string[] = [];
  for (const ref of refs) {
    assert.ok(
      ref.startsWith(`${revision}/`),
      `README asset URL not pinned to ${revision}: ${ref.slice(0, 60)}`,
    );
    const assetPath = ref.slice(revision.length + 1).split(/["\s)]/, 1)[0];
    assert.ok(assetPath);
    paths.push(assetPath);
  }
  const assets = pinnedAssetsDir(revision);
  const missing = paths.filter(
    (assetPath) =>
      !statSync(join(assets, assetPath), { throwIfNoEntry: false })?.isFile(),
  );
  assert.deepEqual(
    missing,
    [],
    `README references asset paths missing from ${revision}: ${JSON.stringify(missing)}`,
  );
});

test("every cited section is in the file it names", () => {
  const payload = shippedPayloadFiles();
  const documents = [...payload.keys()].filter((name) => name.endsWith(".md")).sort();
  const held = new Map<string, DocReading>();
  let cited = 0;
  const stale: string[] = [];

  for (const [name, fullPath] of payload) {
    let text: string;
    try {
      text = utf8Strict.decode(readFileSync(fullPath));
    } catch {
      continue;
    }
    if (!CITED.test(text)) continue;
    text = text.replace(LITERALS_JOINED, "");
    text = text.replace(PATH_WRAP, "/").replace(LINE_WRAP, " ");
    for (const match of text.matchAll(CITATION)) {
      const document = match[1];
      const quoted = match[2];
      if (!document || !quoted) continue;
      cited += 1;
      const dir = posix.dirname(name);
      const near = posix.normalize(dir === "." ? document : posix.join(dir, document));
      const direct = posix.normalize(document);
      let named = [near, direct].filter((d) => payload.has(d));
      if (named.length === 0) {
        named = documents.filter((d) => d.endsWith(`/${document}`));
      }
      if (named.length === 0) {
        stale.push(`${name}: ${document} names no file`);
        continue;
      }
      for (const d of named) {
        if (!held.has(d)) {
          const docPath = payload.get(d);
          if (docPath) held.set(d, reading(readFileSync(docPath, "utf8")));
        }
      }
      if (
        !named.some((d) => {
          const doc = held.get(d);
          return doc !== undefined && holds(doc, quoted);
        })
      ) {
        stale.push(`${name}: ${document}, "${quoted}"`);
      }
    }
  }

  assert.ok(cited > 0, "no section citations found");
  assert.deepEqual(
    stale,
    [],
    `citations of sections their file no longer names:\n${stale.join("\n")}`,
  );
});

function resolveLocalModule(fromPath: string, specifier: string): string | null {
  const base = posix.normalize(posix.join(posix.dirname(fromPath), specifier));
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.js`,
    posix.join(base, "index.ts"),
  ]) {
    if (statSync(join(ROOT, candidate), { throwIfNoEntry: false })?.isFile()) {
      return candidate;
    }
  }
  return null;
}

test("leaf-dev setup imports only vendored packages", () => {
  const vendorTsconfig = JSON.parse(
    readFileSync(join(ROOT, "server/vendor/tsconfig.json"), "utf8"),
  ) as { compilerOptions: { paths: Record<string, string[]> } };
  const vendored = new Set(Object.keys(vendorTsconfig.compilerOptions.paths));
  const visited = new Set<string>();
  const bareImports = new Set<string>();
  // `dev/leaf-dev setup` boots `dev/ts/main.ts` before dynamically loading `setup.ts`.
  const queue = ["dev/ts/main.ts", "dev/ts/commands/setup.ts"];

  while (queue.length > 0) {
    const rel = queue.pop();
    if (rel === undefined || visited.has(rel)) continue;
    visited.add(rel);
    if (!rel.endsWith(".ts") && !rel.endsWith(".js") && !rel.endsWith(".mjs")) {
      continue;
    }
    const parsed = parseSync(rel, readFileSync(join(ROOT, rel), "utf8"), {
      sourceType: "module",
    });
    const firstError = parsed.errors[0];
    if (firstError) {
      throw new Error(`${rel}: ${firstError.message}`);
    }
    const specifiers = [
      ...parsed.module.staticImports.map((imp) => imp.moduleRequest.value),
      ...parsed.module.staticExports.flatMap((exp) =>
        exp.entries
          .map((entry) => entry.moduleRequest?.value)
          .filter((value): value is string => value !== undefined),
      ),
    ];
    for (const spec of specifiers) {
      if (spec.startsWith(".")) {
        const target = resolveLocalModule(rel, spec);
        assert.ok(target !== null, `${rel} imports unresolvable local module ${spec}`);
        queue.push(target);
      } else if (!spec.startsWith("node:") && !spec.startsWith("bun:")) {
        bareImports.add(spec);
      }
    }
  }

  const unvendored = [...bareImports].filter((spec) => !vendored.has(spec)).sort();
  assert.deepEqual(
    unvendored,
    [],
    `leaf-dev setup imports packages not mapped in server/vendor/tsconfig.json: ${JSON.stringify(unvendored)}`,
  );
});
