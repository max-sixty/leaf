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
import { renderMarkdown as render } from "/runtime/shared/markdown.js";

export type MarkdownEditorOptions = {
  /**
   * The Markdown the text is read as.
   *
   * - `"github"`, the default: as GitHub renders a Markdown file.
   * - `"message"`: as a person types into a chat box or a comment. Return breaks the
   *   line, and `__init__`, four leading spaces and a `---` under a line stay as typed.
   *   `renderMarkdown` draws the same reading as HTML.
   */
  readonly markdown?: "github" | "message";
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
  const { markdown = "github", imageUrl } = options;
  return [
    editor({ markdown, ...(imageUrl && { picture: imageUrl }) }),
    arrived,
    // Ahead of the editor's other keymaps, wherever this extension stands among them.
    Prec.high(keymap.of([{ key: "Enter", run: newLine }, ...markdownKeys])),
    EditorView.editorAttributes.of({ class: "lf-markdown" }),
  ];
}

/**
 * HTML for `text` as the editor reads it with `markdown: "message"`. It is safe to put in
 * a page: a tag in the text is shown as its words, and a link or image to anything but a
 * web or mail address is left as its words.
 */
export function renderMarkdown(text: string): string {
  return render(text);
}
