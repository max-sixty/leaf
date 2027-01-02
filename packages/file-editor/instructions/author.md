Use `--package file-editor` when the reader should edit UTF-8 files on the machine
serving the page: a config, a prompt, code, or any file another tool reads as it stands.
Bind each file explicitly with `leaf file bind`; the browser receives each file's label
(its path below the deepest common folder of all bound files, printed by `file bind`)
and contents, never its absolute path. The editor opens files of up to 256 KiB with one
kind of line ending and no control characters, and says why it can't open another.

## Words to read, comment on and change

For a reply, a pull request's text, a commit message or a page of docs, show the words as they will read and
fold the editor under them. The user comments on the reading. They open the editor with
Edit, or by double-clicking a word:

```html
<lf-text-document id="reply" for="reply-editor" preview="markdown"></lf-text-document>
<details>
  <summary>Edit</summary>
  <lf-file-editor id="reply-editor" source="reply-file"></lf-file-editor>
</details>
```

Leave `preview` out for plain text. A Markdown file is edited in the page's interface
type, with spelling checked and no line numbers. In flow, an editor of one file stands as
tall as its words, up to `--lf-file-editor-height`.

## Multi-file navigation and deep links

When an editor lists several bindings, the first opens first; pair it with `lf-file-tree`
(`for="<editor-id>"`) to let the reader switch files. A link to `#<editor-id>:<binding>`
opens that file, and `#<editor-id>:<binding>:<line>` places the caret at that line's
start so notes can point to specific lines. Double-clicking a word in a Markdown preview
bound to the editor with `for` places the caret on that word's line.

## Live readings and `text-document` binding

A reading paired beside the editor — such as `<lf-text-document for="<editor-id>"
preview="markdown">` in an adjacent workspace pane, or a diff against committed text —
binds the editor with `for` and follows unsaved typing about half a second after the
reader pauses, across whichever file is open. Each binding id is also a page data source
holding the on-disk file (`source="<binding>"` shows every write from any writer).
Comments on a reading or its Source tab name the file; the editor's own lines take no
comments because typing changes them under the comment.

## Autosave, conflicts, and surgical edits

Edits save automatically while typing and when switching files. External writes highlight
changed lines and merge with the reader's unsaved edits. A line both changed keeps the
reader's words in the editor and yours in the file until they choose between them, while
every other line goes on saving.

Edit a bound file surgically with a patch or edit tool against its current contents,
never by rewriting the whole file from an earlier read: a full rewrite overwrites words
the reader saved since your read. Edits change the
file outside Leaf's action history (editor Undo is an ordinary edit that saves too); use
`lf-code` for files the reader should not change.

## Scope, unbinding, and export

`leaf file bind` works only on the local Leaf server serving that page. A copy of the page
edits its own copy of a file inside the page directory, and has to be given every other
file again with its own `leaf file bind`. Withdraw access when no longer needed with
`leaf file unbind PAGE BINDING`: the file and saved edits stay intact, while later reads
and saves are refused (including from open editors). An exported page shows the editor
as unavailable, and a published revision is read-only; use `lf-code` when a copy must
travel with the page.
