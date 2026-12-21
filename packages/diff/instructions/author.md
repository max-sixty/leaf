Select this package to show a patch with commentable lines, a rendered Markdown prose
diff, the call-tree diff of a change, or a set of worktree snapshots.

Bind a patch to a source through this package's script. It keeps the whole Git patch, a
record for each file, so one file `lf-diff` can't draw doesn't hold back the rest, and
brings the text around each hunk for the reader to expand. A patch the user is reviewing
should hold still, so give a later one a source of its own.

```bash
git diff <base>...<head> | leaf package run diff patch_manifest.py | leaf data set <page> review-patch
```

```html
<lf-diff id="review-patch" source="review-patch"></lf-diff>
```

`lf-prose-diff` suits a Markdown document whose line diff is noisy, and the `file-tree`
package a patch over many folders.
