/** Repository-level manifest, owner-index, and section-citation contracts.
 *
 * - Plugin manifest safety: `package.json` declares no runtime `dependencies`,
 *   since Claude Code and `pi install` install `dependencies` into the copied
 *   plugin tree where `pnpm-lock.yaml` breaks plugin loading.
 * - Question index (`browser/runtime/owners.md`): every owner named under
 *   "One answer for each question" is still exported by the module it names.
 * - Section citations: every Markdown section citation across shipped payload
 *   files (naming a `.md` file and a quoted heading or rule) still resolves to
 *   an existing Markdown file and section (or sentence, for quotations of 6+
 *   words).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseSync } from "oxc-parser";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ASSETS = join(ROOT, "browser");

const utf8Strict = new TextDecoder("utf-8", { fatal: true });

/** Read the exported symbol names of one ES/TS module via `oxc-parser`. */
function exportedNames(filePath) {
  const source = readFileSync(filePath, "utf8");
  const parsed = parseSync(filePath, source, { sourceType: "module" });
  if (parsed.errors.length > 0) {
    throw new Error(`${filePath}: ${parsed.errors[0].message}`);
  }
  const names = new Set();
  const nodeName = (node) => node.name ?? node.value;
  for (const statement of parsed.program.body) {
    if (statement.type === "ExportAllDeclaration" && statement.exported) {
      names.add(nodeName(statement.exported));
    }
    if (statement.type !== "ExportNamedDeclaration") continue;
    for (const specifier of statement.specifiers) {
      names.add(nodeName(specifier.exported));
    }
    const decl = statement.declaration;
    if (decl?.type === "VariableDeclaration") {
      for (const { id } of decl.declarations) {
        if (id.type === "Identifier") names.add(id.name);
      }
    }
    if (decl && "id" in decl && decl.id) names.add(nodeName(decl.id));
  }
  names.delete("default");
  return names;
}

/** Tracked and unignored regular files a completed change would ship. */
function shippedPayloadFiles() {
  const listed = execFileSync(
    "git",
    ["-C", ROOT, "ls-files", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  const payload = new Map();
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

/** Text as a quotation of it reads: without inline markup, its spacing one space. */
function words(text) {
  return text
    .replace(/[`*_\\]/g, "")
    .replaceAll("’", "'")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

// A section's name: a heading, or the bold words that open a rule, as
// `- **Controls stay where the user aims.**` does.
const SECTION =
  /^(?:#{1,6}[ \t]+(.+?)[ \t#]*|[ \t]*(?:[-*][ \t]+)?\*\*(.+?)\*\*.*)$/gm;
// A quotation this long cites a sentence it quotes, wherever the sentence stands.
const SENTENCE_WORDS = 6;

/** A document's normalized words and the names of its sections. */
function reading(text) {
  const sections = [];
  for (const match of text.matchAll(SECTION)) {
    const raw = match[1] ?? match[2] ?? "";
    sections.push(words(raw).trim().replace(/[.:]+$/, ""));
  }
  return { words: words(text), sections };
}

/** Whether a document holds the section `quoted` names, or the sentence it quotes. */
function holds(doc, quoted) {
  const normalized = words(quoted).trim();
  if (normalized.split(" ").filter(Boolean).length >= SENTENCE_WORDS) {
    return doc.words.includes(normalized);
  }
  return doc.sections.some((section) => section.startsWith(normalized));
}

test("the plugin lists no packages for a harness to install", () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.ok(
    !Object.hasOwn(manifest, "dependencies"),
    "package.json must not declare runtime dependencies (use devDependencies instead)",
  );
});

test("each owner in the question index is exported by its module", () => {
  const text = readFileSync(join(ASSETS, "runtime", "owners.md"), "utf8");
  const afterHeading = text.split("## One answer for each question")[1];
  assert.ok(afterHeading !== undefined, "owners.md is missing the question index");
  const index = afterHeading.split("\n## ")[0];
  const rows = index
    .split("\n")
    .filter(
      (line) =>
        line.startsWith("| ") &&
        !line.startsWith("| ---") &&
        !line.startsWith("| Question"),
    )
    .map((line) => line.split("|")[2] ?? "");

  const owned = [];
  for (const owner of rows) {
    const names = [...owner.matchAll(/`([^`]+)`/g)].map(
      ([, code]) => code.split("(")[0],
    );
    if (names.length > 0 && names[0].endsWith(".js")) {
      owned.push([names[0], names.slice(1)]);
    }
  }
  assert.ok(owned.length > 0, "the question index lists no owners");

  const exportedByModule = new Map();
  for (const [mod] of owned) {
    const modPath = join(ASSETS, "runtime", mod);
    if (!exportedByModule.has(mod)) {
      exportedByModule.set(mod, exportedNames(modPath));
    }
  }

  const missing = [];
  for (const [mod, names] of owned) {
    const exportsSet = exportedByModule.get(mod);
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

test("every cited section is in the file it names", () => {
  const payload = shippedPayloadFiles();
  const documents = [...payload.keys()].filter((name) => name.endsWith(".md")).sort();
  const held = new Map();
  let cited = 0;
  const stale = [];

  for (const [name, fullPath] of payload) {
    let text;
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
          held.set(d, reading(readFileSync(payload.get(d), "utf8")));
        }
      }
      if (!named.some((d) => holds(held.get(d), quoted))) {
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
