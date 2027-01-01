/* Leaf's Markdown editor (browser/runtime/annotations/composing/markdown-editor.ts) as
 * the npm package `codemirror-markdown-editor`, for any CodeMirror 6 editor. Leaf's own
 * fields run the same modules from source and never load this package, which
 * `build/npm.ts` builds.
 */
import type { Extension } from "@codemirror/state";
import { EditorView, keymap, Prec } from "/vendor/codemirror.esm.js";
import {
  markdownEditor as editor,
  markdownKeys,
  newLine,
} from "/runtime/annotations/composing/markdown-editor.js";
import { arrived } from "/runtime/annotations/composing/field-editor-reading.js";
import { makeMarkdown } from "/runtime/shared/markdown.js";

export type MarkdownEditorOptions = {
  /** The address to draw an image from, given the one in the text. */
  readonly imageUrl?: (src: string) => string;
};

/**
 * A CodeMirror extension that draws the text as its Markdown reads, and shows the syntax
 * where the caret is. The document stays the Markdown source.
 *
 * Its styles are in `codemirror-markdown-editor/style.css`.
 */
export function markdownEditor(options: MarkdownEditorOptions = {}): Extension {
  const { imageUrl } = options;
  return [
    editor(imageUrl ? { picture: imageUrl } : {}),
    arrived,
    // Ahead of the editor's other keymaps, wherever this extension stands among them.
    Prec.high(keymap.of([{ key: "Enter", run: newLine }, ...markdownKeys])),
    EditorView.editorAttributes.of({ class: "lf-markdown" }),
  ];
}

let parser: ReturnType<typeof makeMarkdown> | undefined;
/**
 * HTML for `text` as the editor reads it. It is safe to put in a page: a tag in the text
 * is shown as its words, and a link or image to anything but a web or mail address is left
 * as its words.
 *
 * `breaks` says whether a line break in a paragraph stays one, as in a GitHub comment, or
 * is a space, as in a file on GitHub.
 */
export function renderMarkdown(
  text: string,
  { breaks = true }: { readonly breaks?: boolean } = {},
): string {
  parser ??= makeMarkdown();
  return parser.set({ breaks }).render(text, { links: {} });
}
