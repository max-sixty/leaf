Select this package to show a patch with commentable lines, a rendered Markdown prose
diff, the call-tree diff of a change, or a set of worktree snapshots.

## A patch review

A review lets its reader check each finding where they read it, and tells them which code
they can skip. Under a finding, show the lines that prove it and no more, from every file
they are in, in an `lf-diff` holding only those hunks, with an `lf-diff-note` on the line
that matters.

Put the whole patch last, `collapsed`, split by what to do with it: one `lf-diff` for each
part under a heading that says so, from the files still worth reading to the ones to skip,
beside what makes skipping them safe, such as the check that found only moved lines. The
producer takes a path after `--`, so give the last part everything the others leave out
(`-- . ':(exclude)src/app.py'`), and no file goes missing.

Select `file-tree` too when directory hierarchy helps the reader navigate; its author
instructions describe the pair. For Markdown whose line diff is noisy from hard-wrapping
or table re-padding, use `lf-prose-diff` with `before` and `after` or `for` instead.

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
leaf package run diff patch_manifest.ts <base>...<head> | leaf data set <page> review-patch
```

Given no arguments, the script reads a patch from elsewhere, such as `gh pr diff`, on
stdin.

Rerun the pipeline to refresh the open page. `references/authoring-evidence.md`, "Source
files and media", owns when evidence follows a source and when it keeps a snapshot.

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
git show HEAD:README.md | jq -Rs '{name: "README.md", text: .}' | leaf data set <page> readme-committed
```

## Worktree snapshots

Give `lf-worktree-diffs` one `lf-worktree` per snapshot in review order (no limit on how
many) and set `open` on the first useful snapshot. Set count attributes when the patch
omits files (such as untracked or binary-only changes). Name the comparison and inclusion
scope (`merge-base..HEAD` vs working tree, and how untracked files are handled).
`status="clean"` describes that comparison, not necessarily an uncommitted working tree;
explain an unavailable snapshot in its body. Snapshots may come from different
repositories; label illustrative evidence as such.

Inside each `lf-worktree`, open with a paragraph for the commit subject and working-tree
state, an optional `<aside>` for commentable agent commentary (omit when the evidence
speaks for itself), a `<details><summary>Snapshot details</summary>` listing full commit
and comparison-base hashes, repository path (and worktree path if commentable), scope,
and capture time, and an `lf-diff` (describing binary changes in prose when there is no
textual patch). `lf-worktree-diffs` displays supplied snapshots; it does not discover
directories or run Git in the browser.
