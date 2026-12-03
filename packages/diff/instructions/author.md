Select this package to show a patch with commentable lines, a rendered Markdown prose
diff, the call-tree diff of a change, or a set of worktree snapshots.

## A patch review

`lf-diff` has its own file listing. When directory hierarchy helps the reader navigate
the patch, select `file-tree` too; its author instructions describe the navigator and
selected-file composition. A small flat patch can use `lf-diff`'s listing alone. For
Markdown documents whose line diff is noisy from hard-wrapping or table re-padding, use
`lf-prose-diff` with `before` and `after` or `for` instead.

## Supplying a patch

Keep the complete Git patch, including file-operation metadata: files without textual
hunks still have commentable rows. A source-bound patch:

```html
<lf-diff id="review-patch" source="review-patch"></lf-diff>
```

Pipe the patch through this package's producer script (`leaf page instructions <page>
--contract unified-diff | jq -er '.producer'`), which splits the patch into one record
per file — so `lf-diff` refuses only a file it cannot draw rather than the whole patch —
and includes modified files' preimages for expanding hidden lines:

```bash
git diff <base>...<head> | leaf package run diff patch_manifest.py | leaf data set <page> review-patch
```

Rerun the pipeline to refresh the open page. Reserve measured `data-height` on a
`source` diff when content below must hold still (`page check --render` reports the
drawn height); leave `data-height` off an inline `<pre>` patch.
`references/authoring-evidence.md`, "Source files and media", owns when evidence follows
a source and when it keeps a snapshot.

## Comparing against an earlier text

When comparing an edited file against an earlier version with `before` + `for` (tracks
typing after a pause across whichever file a multi-file editor has open) or `before` +
`after` (bound to a `leaf file bind` source to follow every disk write), set the earlier
text as a `text-document` source and rerun after a commit:

```bash
git show HEAD:README.md | jq -Rs '{name: "README.md", text: .}' | leaf data set <page> readme-committed
```

## Worktree snapshots

Give `lf-worktree-diffs` one `lf-worktree` per snapshot in review order (no limit on how
many) and set `open` on the first useful snapshot. Get counts from the same Git
comparison as the patch (such as `--numstat`), retaining Git's binary vs textual
distinction, and name the comparison and inclusion scope (`merge-base..HEAD` vs working
tree, and how untracked files are handled). `status="clean"` describes that comparison,
not necessarily an uncommitted working tree; never count an unavailable snapshot as
zero (omit counts and explain the problem in its body). Snapshots may come from
different repositories; label illustrative evidence as such.

Inside each `lf-worktree`, open with a paragraph for the commit subject and working-tree
state, an optional `<aside>` for commentable agent commentary (omit when the evidence
speaks for itself), a `<details><summary>Snapshot details</summary>` listing full commit
and comparison-base hashes, repository path (and worktree path if commentable), scope,
and capture time, and an `lf-diff` (describing binary changes in prose when there is no
textual patch). `lf-worktree-diffs` displays supplied snapshots; it does not discover
directories or run Git in the browser.
