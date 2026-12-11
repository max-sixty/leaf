/* Code blocks and text documents paint each token colour through separate highlights
   named by the colour's variable (lib/syntax-tokens.js, `tokenHighlight`):
   `browser/runtime/marks.css` declares `lf-syntax-*` on `[data-lf-syntax]` and its
   descendants, and `packages/default/styles/text-document.css` declares `lf-token-*` on
   windowed text-document rows so scrolling a document never touches plain code blocks.
   Every colour the token theme gives must have both, or its tokens stand in plain ink. */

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

test("every token colour has the highlight rule that paints it", () => {
  const colours = new Set(
    leafTheme.tokenColors
      .map(({ settings }) => settings.foreground)
      .filter((colour) => colour && colour !== foreground),
  );
  assert.ok(colours.size > 0);
  for (const colour of colours) {
    const name = colour.match(/^var\(--lf-([\w-]+)\)$/)?.[1];
    assert.ok(name, `${colour} is no colour variable`);
    assert.match(
      marksCss,
      new RegExp(
        `\\[data-lf-syntax\\]::highlight\\(lf-syntax-${name}\\),\\s*\\[data-lf-syntax\\] \\*::highlight\\(lf-syntax-${name}\\) \\{\\s*color: var\\(--lf-${name}\\);`,
      ),
      `marks.css has no rule painting lf-syntax-${name}`,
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
