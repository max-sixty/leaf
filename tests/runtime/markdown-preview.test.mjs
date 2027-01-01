/* A field's preview (annotations/composing/field-editor-preview.js) draws what its sent
   message or its body will, from the reading of the renderer that draws them. A rule the
   renderer enables whose tokens the preview doesn't draw leaves its construct as source
   in the field while the message or body renders it. This holds every rule the parser
   enables (lib/markdown.js, `makeMarkdown`) to the token types the preview draws
   (`DRAWN`), or to an exception that says why its source stays as typed. It holds the
   same of a Markdown file's reading, which the editor's npm package draws. */

import assert from "node:assert/strict";
import test from "node:test";

import { DRAWN } from "/runtime/annotations/composing/field-editor-preview.js";
import { makeMarkdown } from "/runtime/lib/markdown.js";

// What each rule emits that a reader sees, by the token type the preview reads it as:
// markdown-it's own rules, the task-list plugin's and Leaf's. [] is a rule that emits
// nothing seen: it drives, joins or annotates other rules' tokens.
const EMITS = {
  // core
  normalize: [],
  block: [],
  strip_references: [],
  inline: [],
  "github-task-lists": ["html_inline"],
  linkify: ["link_open"],
  text_join: [],
  // A formula is the code span it is typed as, its dollars the span's markers.
  inline_formulas: ["code_inline"],
  safe_links: [],
  // block
  fence: ["fence"],
  blockquote: ["blockquote_open"],
  hr: ["hr"],
  table: ["table_open", "tr_open"],
  list: ["bullet_list_open", "ordered_list_open", "list_item_open"],
  heading: ["heading_open"],
  paragraph: ["paragraph_open"],
  // inline, both passes
  text: ["text"],
  // A break is the source's own line break.
  newline: [],
  // An escape's text_special is joined into the text around it.
  escape: ["text"],
  backticks: ["code_inline"],
  strikethrough: ["s_open"],
  emphasis: ["em_open", "strong_open"],
  link: ["link_open"],
  image: ["image"],
  autolink: ["link_open"],
  entity: ["text"],
  balance_pairs: [],
  fragments_join: [],
};

// The rules whose constructs stay as typed in the draft, and why.
const AS_TYPED = {
  reference: "a reference definition shows as typed, though the message drops its line",
  html_block: "a file's HTML shows its tags, and a message's reads as text",
  html_inline: "a file's HTML shows its tags, and a message's reads as text",
  replacements: "the typographer is off, so the rule changes nothing",
  smartquotes: "the typographer is off, so the rule changes nothing",
};

// The rules one reading has and the other doesn't, by the option that makes it.
const READINGS = [
  {
    options: {},
    emits: {
      blank_lines: [],
      fence_words: ["fence"],
      line_start: ["paragraph_open"],
      line_backslash: ["text"],
      underscores: ["text"],
    },
  },
  {
    options: { file: null },
    emits: {
      front_matter: ["fence"],
      code: ["code_block"],
      lheading: ["heading_open"],
    },
  },
];

test("the field draws each construct its message or body renders, or keeps one listed as typed", async () => {
  for (const { options, emits } of READINGS) {
    const gaps = [];
    const listed = new Set();
    const drawn = { ...EMITS, ...emits };
    const markdown = makeMarkdown(options);
    // The exceptions for markup and typography rest on these.
    assert.equal(markdown.options.html, "file" in options);
    assert.equal(markdown.options.typographer, false);
    const enabled = [
      markdown.core.ruler,
      markdown.block.ruler,
      markdown.inline.ruler,
      markdown.inline.ruler2,
    ].flatMap((ruler) =>
      ruler.__rules__.filter((rule) => rule.enabled).map((rule) => rule.name),
    );
    for (const name of enabled) {
      listed.add(name);
      if (name in AS_TYPED) continue;
      if (!(name in drawn)) gaps.push(`${name}: enabled, but neither drawn nor listed`);
      else
        for (const type of drawn[name])
          if (!DRAWN.has(type))
            gaps.push(`${name}: the field leaves its ${type} as source`);
    }
    // A rule the parser doesn't enable leaves its entry claiming what nothing emits.
    for (const name of [...Object.keys(drawn), ...Object.keys(AS_TYPED)])
      if (!listed.has(name)) gaps.push(`${name}: listed, but not enabled`);
    assert.deepEqual(gaps, []);
  }
});
