import assert from "node:assert/strict";
import test from "node:test";
import { adoptRegistry, registry } from "../../browser/runtime/state/registry.js";
import { overflowFor } from "../../packages/diff/widgets/overflow.js";

test("a diff wraps the files the page's language table calls Markdown, and plain text", (t) => {
  const before = registry.$languages;
  t.after(() => {
    registry.$languages = before;
  });
  // A page whose packages call another extension Markdown, and take `md` away.
  adoptRegistry({
    $languages: {
      names: [],
      paths: { markdown: "markdown", mdx: "markdown", md: "text" },
    },
  });
  assert.equal(overflowFor("docs/a.mdx", null), "wrap");
  assert.equal(overflowFor("docs/A.MARKDOWN", null), "wrap");
  assert.equal(overflowFor("docs/a.md", null), "scroll");
  assert.equal(overflowFor("notes.txt", null), "wrap");
  assert.equal(overflowFor("Makefile", null), "scroll");
  assert.equal(overflowFor("docs/a.mdx", "scroll"), "scroll");
});
