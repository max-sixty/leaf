Use `--package file-editor` when the reader should edit UTF-8 files on the machine
serving the page: a config, a prompt, code, or any file another tool reads as it stands.
Bind each file explicitly with `leaf file bind`; the browser receives each file's label
(its path below the deepest common folder of all bound files, printed by `file bind`)
and contents, never its absolute path. The editor opens files of up to 256 KiB with one
kind of line ending and no control characters, and says why it can't open another.

## Words to read, comment on and change

For a reply, a pull request's text, a commit message or a page of docs, show the file as
it will read, under its folded editor. The user comments on the reading:

```html
<details>
  <summary>Edit</summary>
  <lf-file-editor id="reply-editor" source="reply-file"></lf-file-editor>
</details>
<lf-text-document id="reply" source="reply-file" preview="markdown"></lf-text-document>
```

Name the file with `source` on the reading too, so that it shows what would be posted. An
edit reaches it once saved, and the fold says when the editor holds words that the file
doesn't. Above the reading, the editor keeps its place as the reading grows. Leave
`preview` out for plain text.

A Markdown file is edited in the page's interface type, with spelling checked and no line
numbers. In flow, an editor of one file stands as tall as its words, up to
`--lf-file-editor-height`.

## Several files, and links to a line

When an editor lists several bindings, the first opens first; pair it with `lf-file-tree`
(`for="<editor-id>"`) to let the reader switch files. A link to `#<editor-id>:<binding>`
opens that file, and `#<editor-id>:<binding>:<line>` places the caret at that line's
start so notes can point to specific lines.

To follow the user's typing before it is saved, or whichever of several files is open, bind
a reading or a diff to the editor with `for="<editor-id>"` in place of `source`.
Double-clicking a word in a Markdown preview bound that way puts the caret on its line.
The editor's own lines take no comments, because typing changes them under the comment.

## Autosave and conflicts

Edits save while the reader types. Lines that another writer changed are highlighted and
merged with the reader's unsaved edits. A line both changed keeps the reader's words in the
editor and yours in the file until they choose between them.

Edit a bound file with a patch or edit tool against its current contents. Rewriting it
whole from an earlier read overwrites words the reader has saved since. Edits change the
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
