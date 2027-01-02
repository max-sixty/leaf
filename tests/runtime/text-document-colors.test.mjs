/* Code blocks, diffs and text documents paint each token color through separate highlights
   named by the color's variable (lib/syntax-tokens.js, `tokenHighlight`):
   `browser/runtime/marks.css` declares `lf-syntax-*` on `[data-lf-syntax]` and its
   descendants, `packages/diff/styles/diff-drawn.css` declares them on a diff's lines, and
   `packages/default/styles/text-document.css` declares `lf-token-*` on
   windowed text-document rows so scrolling a document never touches plain code blocks.
   Every color the token theme gives must have each, or its tokens stand in plain ink. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { foreground, leafTheme } from "../../build/entries/syntax/entry.mjs";

const marksCss = readFileSync(
  new URL("../../browser/runtime/marks.css", import.meta.url),
  "utf8",
);
const textDocumentCss = readFileSync(
  new URL("../../packages/default/styles/text-document.css", import.meta.url),
  "utf8",
);
const diffCss = readFileSync(
  new URL("../../packages/diff/styles/diff-drawn.css", import.meta.url),
  "utf8",
);

test("every token color has the highlight rule that paints it", () => {
  const colors = new Set(
    leafTheme.tokenColors
      .map(({ settings }) => settings.foreground)
      .filter((color) => color && color !== foreground),
  );
  assert.ok(colors.size > 0);
  for (const color of colors) {
    const name = color.match(/^var\(--lf-([\w-]+)\)$/)?.[1];
    assert.ok(name, `${color} is no color variable`);
    assert.match(
      marksCss,
      new RegExp(
        `\\[data-lf-syntax\\]::highlight\\(lf-syntax-${name}\\),\\s*\\[data-lf-syntax\\] \\*::highlight\\(lf-syntax-${name}\\) \\{\\s*color: var\\(--lf-${name}\\);`,
      ),
      `marks.css has no rule painting lf-syntax-${name}`,
    );
    assert.match(
      diffCss,
      new RegExp(
        `\\[data-line\\] span::highlight\\(lf-syntax-${name}\\) \\{\\s*color: var\\(--lf-${name}\\);`,
      ),
      `diff-drawn.css has no rule painting lf-syntax-${name}`,
    );
    assert.match(
      textDocumentCss,
      new RegExp(
        `lf-text-document \\.lf-text-document-run > \\*::highlight\\(lf-token-${name}\\) \\{\\s*color: var\\(--lf-${name}\\);`,
      ),
      `text-document.css has no rule painting lf-token-${name}`,
    );
  }
});
