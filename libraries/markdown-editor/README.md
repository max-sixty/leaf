# codemirror-markdown-editor

A [CodeMirror 6](https://codemirror.net/) extension that draws Markdown as it reads, and
shows the syntax where the caret is. The document stays the Markdown source.

<img width="560" alt="A caret moves through a short list and table. The stars, backticks and brackets it reaches show in the text, and so does the Markdown of the table row it enters. They are hidden again when it leaves. Return adds an item to the task list." src="https://raw.githubusercontent.com/max-sixty/leaf-assets/04c6aef8e01b83cc20f45e3185d8941b31e87163/libraries/markdown-editor/demo.gif">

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

## Keys, presses and pastes

- Return in a list or quote starts the next line with its marker. On a line that holds
  only a marker, it ends the list or quote.
- Home and End stop at the words a line shows, and Home then goes to the line's start.
- A press on a link, an image or a task's box puts the caret in its source.
- Formatted text pasted from a page arrives as Markdown, with its links, emphasis, code and
  headings. So does a list pasted on an empty line. A table arrives as its plain text.

Every other key edits the source, as in a plain text box. CodeMirror's `defaultKeymap`
indents a line with Ctrl+] (Cmd+] on a Mac), which nests a bulleted item.

An app that gives Return a job of its own, such as sending a message, binds it at
`Prec.highest`. Shift+Return still starts a new line.

## Options

`markdownEditor({ markdown, imageUrl })`

- `markdown` says how the text is read:
  - `"github"`, the default, reads it as GitHub renders a file. Front matter is drawn as
    code, and HTML stays as typed.
  - `"message"` reads it as a person types into a chat box or a comment. Return breaks the
    line, and `__init__`, four leading spaces and a `---` under a line stay as typed.
- `imageUrl(src)` gives the address to draw an image from, for one the page can't load as
  written, such as a path in a repository.

A formula is written as GitHub's ``$`x^2`$`` or a fenced block of `math`. `$x^2$` stays
as typed, since a dollar sign is as often a price.

## Showing a message once it is sent

`renderMarkdown(text)` gives the HTML for a text that the editor reads as `"message"`, so
the two agree on every construct. It runs in the browser.

The HTML is safe to put in a page: a tag in the text comes out as its words, and a link or
image whose address isn't a web or mail one comes out as its words too. It carries no
styles, so the app gives it its own. A formula comes out as
`<code class="language-math">`, and each block's `data-lf-gap` counts the blank lines typed
above it.

## Styles

Colors come from the color of the text around the editor, so it fits light and dark
pages. Set `color-scheme: dark` on a dark page, so that the browser draws task boxes to
match. [`style.css`](https://github.com/max-sixty/leaf/blob/main/libraries/markdown-editor/style.css)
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

## What it holds to

[The editor's principles](https://github.com/max-sixty/leaf/blob/main/libraries/markdown-editor/PRINCIPLES.md)
say what a person writing in it can count on, such as which lines stay still as the caret
moves, with every exception.

## Where it comes from

This is the editor in [Leaf](https://github.com/max-sixty/leaf), where people comment on
an agent's work. It is developed there, and issues go to
[Leaf's tracker](https://github.com/max-sixty/leaf/issues). It isn't made by the
CodeMirror team.
