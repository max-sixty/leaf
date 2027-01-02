Select this package to show a patch with commentable lines, a rendered Markdown prose
diff, the call-tree diff of a change, or a set of worktree snapshots.

## A patch review

A review lets its reader check each finding where they read it. Under a finding, show the
lines that prove it and no more, from every file they are in, in an `lf-diff` holding
only those hunks, with an `lf-diff-note` on the line that matters. Put the whole patch
last, `collapsed`.

Select `file-tree` too when directory hierarchy helps the reader navigate; its author
instructions describe the pair.

## Supplying a patch

Keep the complete Git patch, including file-operation metadata: files without textual
hunks still have commentable rows. A source-bound patch:

```html
<lf-diff id="review-patch" source="review-patch"></lf-diff>
```

In the repository, give this package's producer script `git diff`'s own arguments. It
splits the patch into one record per file, so `lf-diff` refuses only a file it cannot draw
rather than the whole patch, and it includes modified files' preimages for expanding
hidden lines:

```bash
leaf package run diff patch_manifest.ts <base>...<head> | leaf data set <page> review-patch --contract unified-diff
```

Given no arguments, the script reads a patch from elsewhere, such as `gh pr diff`, on
stdin.

When you present a patch, keep the id of the version it shows, since the working copy can
move on before the user replies. For committed work that is the commit. For uncommitted
work, take a snapshot: run from the repository, this prints an id for its files as they
stand, new ones included:

```bash
leaf package run diff patch_manifest.ts --snapshot
```

To show only what a later round changed, compare the kept id with a new snapshot, and keep
the new one. Where the review covered only some paths, pass the same ones, with any the
round added:

```bash
leaf package run diff patch_manifest.ts <kept> <new> [-- <paths>] | leaf data set <page> round-2 --contract unified-diff
```

A snapshot holds only the commit a submodule is at, so review a change inside one from the
submodule's own repository.

Rerun the pipeline to refresh the open page. A widget shows its source's current value in
every revision and thread, so give a patch that the user has reviewed a source id of its
own, and load the mended one under another.

## Deep links

A link to `#<diff-id>:["<path>","file"]` opens that file, and
`#<diff-id>:["<path>","source","old"|"new",<line>]` jumps to that side's source line
(using the previous path for `"old"` on a rename; copies share the original path, so
`"old"` on a copied-and-edited file is ambiguous). Following the link selects the file in
`view="file"`, or clears the filter when it hides the file, opens its fold, and expands
hidden lines when a preimage is present. Write `href` single-quoted
(`href='#review-patch:["src/app.py","source","new",42]'`) or percent-encode `"` as `%22`
inside double quotes.

## Comparing against an earlier text

When comparing an edited file against an earlier version with `before` + `for` (tracks
typing after a pause across whichever file a multi-file editor has open) or `before` +
`after` (bound to a `leaf file bind` source to follow every disk write), set the earlier
text as a `text-document` source and rerun after a commit:

```bash
git show HEAD:README.md | jq -Rs '{name: "README.md", text: .}' | leaf data set <page> readme-committed --contract text-document
```
