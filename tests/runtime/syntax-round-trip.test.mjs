/* Colouring keeps the source: every declared language's tokens spell back the words
   they colour, whatever the source holds, and the diff renderer has a grammar for each
   language, so no file of a declared language renders without its words. A heredoc's
   body is a string, not a command a name colours. */

import assert from "node:assert/strict";
import test from "node:test";
import { syntax } from "/runtime/lib/syntax-tokens.js";
import registry from "../../browser/registry.json" with { type: "json" };
import { parsePatchFiles } from "/vendor/pierre-parser.esm.js";
import { DiffHunksRenderer, renderHTML } from "/vendor/pierre-diffs.esm.js";
import { themeName } from "/vendor/syntax.esm.js";

// Every language the registry declares, read where an author's page reads it rather
// than from the loader built from it, so a grammar the loader lost fails here.
const languages = registry.$languages.names;

const SAMPLES = [
  'def f(x):\n    """doc\n    <b>&amp;</b>\n    """\n    return f"{x!r}"  # ok\n',
  '# c\ncd x && ls -la | grep "a b" > /dev/null\n',
  'leaf page check "$OUTPUT" --render\r\n\r\n# tail\r\n',
  "\tleaf\rpage\r\ncheck ./review\n\n",
  "cat <<'EOF'\nleaf is literal text\nEOF\n",
  "",
  '{"a": [1, 2, {"b": null}], "c": "<>&"}\n',
  "@@ -1 +1 @@\n-a <b>\n+c &d\n",
  "SELECT_MODE_SCOPE * FROM t WHERE a = 'x''y'; -- note\n",
  '<!doctype html>\n<a href="x?a=1&b=2">t &amp; u</a>\n',
];

test("each language's tokens spell back every source", async () => {
  const changed = [];
  for (const lang of languages)
    for (const source of SAMPLES) {
      const { tokens } = await syntax(source, lang);
      const back = tokens.map((token) => token.text).join("");
      if (back !== source) changed.push([lang, source, back]);
    }
  assert.deepEqual(changed, []);
});

test("the diff renderer draws a file of each language", async () => {
  const patch = [
    "diff --git a/example.txt b/example.txt",
    "--- a/example.txt",
    "+++ b/example.txt",
    "@@ -1 +1 @@",
    "-old",
    "+new",
  ].join("\n");
  const missing = [];
  for (const lang of languages) {
    const file = parsePatchFiles(patch, { throwOnError: true })[0].files[0];
    file.lang = lang;
    const renderer = new DiffHunksRenderer({
      theme: themeName,
      diffStyle: "unified",
      useTokenTransformer: false,
    });
    const rendered = await renderer.asyncRender(file);
    const html = renderHTML(rendered.columns.unified.map((row) => row.content));
    if (!html.includes("new")) missing.push(lang);
  }
  assert.deepEqual(missing, []);
});

test("a heredoc's body is a string, not a command", async () => {
  const { tokens } = await syntax("cat <<'EOF'\nleaf is literal text\nEOF\n", "bash");
  assert.ok(
    tokens.some(
      (token) =>
        token.style.color === "var(--lf-syn-string)" &&
        token.text.includes("leaf is literal text"),
    ),
  );
  assert.ok(
    !tokens.some(
      (token) =>
        token.style.color === "var(--lf-syn-name)" && token.text.includes("leaf"),
    ),
  );
});
