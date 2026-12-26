[YOU]
Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
The change swaps the raw API objects for the table's row struct in JSON, which looks like more than a filter fix. I'll run both versions to check while I set up the page.

[THE AGENT]
The test harness only needs each copy to be a git repo, so that failure came from my setup. I'll fix that and shrink the candidate fix.

[THE AGENT]
Everything I need is verified: the filter works, but every `--output json` user gets a different schema. Now I'll write the page.

[THE AGENT]
I wouldn't merge this yet. It fixes `--active`, but it also changes the JSON format of `glab token list` for everyone, so existing scripts can silently get nothing back. The review is ready, with a small repair I've tested in a separate copy:

<link to the page>

The page asks whether to merge as is, repair first (my recommendation), or leave it unmerged. If you pick the repair, I'll apply it to `review` with extra tests and leave it uncommitted. Nothing in your repository has changed so far.

The token command tests pass on the branch, but the new one expects the changed format. I didn't run the full test suite or try it against a real GitLab server. I also haven't read issue #8155, so check there whether the new format was intentional.
