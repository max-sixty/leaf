/* The options the Markdown editor takes from its owner
   (annotations/composing/markdown-editor.js), which its npm package passes on
   (libraries/markdown-editor/). field-editor.test.mjs holds the rest of it. */
import assert from "node:assert/strict";
import test from "node:test";

import { markdownEditor } from "/runtime/annotations/composing/markdown-editor.js";
import { Compartment, EditorState, EditorView } from "/vendor/codemirror.esm.js";

test("a change of options draws the draft again", () => {
  const editor = new Compartment();
  let state = EditorState.create({
    doc: "![](b.png)\n\nz",
    selection: { anchor: 12 },
    extensions: [editor.of(markdownEditor())],
  });
  const pictures = () => {
    const found = [];
    for (const provider of state.facet(EditorView.decorations)) {
      const set = typeof provider === "function" ? provider({ state }) : provider;
      set.between(0, state.doc.length, (_from, _to, { spec }) => {
        if (spec.widget?.src) found.push(spec.widget.src);
      });
    }
    return found;
  };
  assert.deepEqual(pictures(), ["b.png"]);
  const effects = editor.reconfigure(
    markdownEditor({ picture: (src) => `/files/${src}` }),
  );
  state = state.update({ effects }).state;
  assert.deepEqual(pictures(), ["/files/b.png"]);
});
