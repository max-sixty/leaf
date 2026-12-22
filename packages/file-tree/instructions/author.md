Select the `file-tree` package for a directory navigator when the folder hierarchy
helps the reader move among many files.

Keep an ordinary document outline in `lf-toc`.

Name the widget whose files it lists with `for`, or a `file-list` source with `source`.
Beside a patch:

```html
<lf-file-tree id="changed-files" for="patch" aria-label="Changed files"></lf-file-tree>
<lf-diff id="patch" source="changes" view="file"></lf-diff>
```

The diff's `view="file"` presents the selected file beside the navigator. Give
the patch enough width to read, keep the navigator available while reading it,
and provide an obvious route back to the file list when the regions stack on a
phone. In a report that uses a patch as evidence, keep it with the text that refers to it.

With `file-editor`, name an editor that holds several bound files, and the
navigator lists them and opens the one the reader picks.

The navigator fills a definite-height grid or flex container, such as a
workspace pane's body. In ordinary flow, `--lf-file-tree-height` chooses its
bounded height while the listing scrolls.
