Select this package to show a patch with commentable lines, a rendered Markdown prose
diff, the call-tree diff of a change, or a set of worktree snapshots.

`lf-diff` lists its own files, which is enough for a small flat patch. Where the folder
hierarchy helps the reader move around, select `file-tree` too. For Markdown whose line
diff is noisy from hard-wrapping, use `lf-prose-diff`.

## Supplying a patch

Pipe the complete Git patch, with Git's default `a/` and `b/` prefixes, through this
package's script into a source the element names:

```bash
git diff <base>...<head> | leaf package run diff patch_manifest.py | leaf data set <page> review-patch
```

```html
<lf-diff id="review-patch" source="review-patch"></lf-diff>
```

The script splits the patch by file, so `lf-diff` refuses only a file it cannot draw,
and includes each modified file's earlier text, so hidden lines expand. Run it again to
refresh the open page. `references/authoring-evidence.md`, "Source files and media",
says when evidence follows a source and when it keeps a snapshot.

## Deep links

A link to `#<diff-id>:["<path>","file"]` opens that file, and
`#<diff-id>:["<path>","source","old"|"new",<line>]` goes to that line of the old or new
side, opening what hides it. Write `href` single-quoted
(`href='#review-patch:["src/app.py","source","new",42]'`), or with `%22` for each `"`.
After a rename, `"old"` takes the previous path.
