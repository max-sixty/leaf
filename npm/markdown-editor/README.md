# codemirror-markdown-editor

A [CodeMirror 6](https://codemirror.net/) extension that draws Markdown as it reads, and
shows the syntax where the caret is. The document stays the Markdown source.

<img width="560" alt="A caret moves through a short list and table. The stars, backticks, brackets and table bars it reaches show in the text, and are hidden again when it leaves. Return adds an item to the task list." src="https://raw.githubusercontent.com/max-sixty/leaf-assets/29d6d2d804fb98d72e3f2a0eb0c3d6fef859dc15/npm/markdown-editor/demo.gif">

It draws headings, emphasis, links, images, lists, task lists, quotes, code blocks, rules,
tables and formulas.

## Use

```sh
npm install codemirror-markdown-editor @codemirror/commands @codemirror/state @codemirror/view
```

```js
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorView, keymap } from "@codemirror/view";
import { markdownEditor } from "codemirror-markdown-editor";
import "codemirror-markdown-editor/style.css";

new EditorView({
  doc: "# Hello\n\nSome **bold** words.",
  parent: document.body,
  extensions: [
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdownEditor(),
  ],
});
```

## Keys and pastes

- Return in a list or quote starts the next line with its marker. On a line that holds
  only a marker, it ends the list or quote.
- Home and End stop at the words a line shows, then at the line's start.
- A formatted paste, such as a list from a web page, arrives as Markdown.

Every other key edits the source, as in a plain text box.

An app that gives Return a job of its own, such as sending a message, binds it at
`Prec.highest`. Shift+Return still starts a new line.

## Options

`markdownEditor({ markdown, imageUrl })`

- `markdown` says how the text is read:
  - `"github"`, the default, reads it as GitHub renders a file. Front matter is drawn as
    code, and HTML stays as typed.
  - `"message"` reads it as a person types into a chat box or a comment. Return breaks the
    line, and `__init__`, four leading spaces and a `---` under a line stay as typed.
    `renderMarkdown(text)` gives the same reading as HTML, to show the message once it is
    sent. It shows a tag in the text as its words, and keeps only web and mail links, so
    its HTML is safe to put in a page.
- `imageUrl(src)` gives the address to draw an image from, for one the page can't load as
  written, such as a path in a repository.

## Styles

Colors come from the color of the text around the editor, so it fits light and dark
pages. [`style.css`](https://github.com/max-sixty/leaf/blob/main/npm/markdown-editor/style.css)
lists the custom properties for colors, type and spacing. Set them on `.cm-editor`:

```css
.cm-editor {
  --lf-accent: #b3541e;
  --lf-mono: "JetBrains Mono", monospace;
}
```

## Limits

- Each key reads the whole document again. On an M5 Max that takes 4 ms at 8 KB, 14 ms at
  40 KB and 33 ms at 120 KB.
- Code isn't colored by language.
- The parser and the paste conversion come inside the package, 70 KB compressed. Formulas
  add 75 KB, loaded when a document first holds one.

## Where it comes from

This is the editor in [Leaf](https://github.com/max-sixty/leaf), where people comment on
an agent's work. It is developed there, and issues go to
[Leaf's tracker](https://github.com/max-sixty/leaf/issues).
