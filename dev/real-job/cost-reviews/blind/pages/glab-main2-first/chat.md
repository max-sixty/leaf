[YOU]
Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
The main risk is already visible: this changes the shape of the JSON, not just which tokens are in it. I'll put the change on the page first, then test that.

[THE AGENT]
The change is up to read, no verdict yet: <link to the page>

[THE AGENT]
Tests pass on the branch. The scratch copies only need a git root, so I'll fix that and also try a smaller fix there.

[THE AGENT]
Confirmed: the branch renames and retypes every JSON field, even without `--active`. I'll check what that does to a typical script, then publish the verdict.

[THE AGENT]
Don't merge this as it is. It fixes `--active`, but it also renames every field in the `glab token list` JSON and changes several types, even without `--active`. Scripts that read that output can break without an error.

The review is ready: <link to the page>

The page asks whether to merge anyway, have me fix it on this branch (my recommendation), or send it back to the author. I tried a small fix in a scratch copy: it keeps the JSON as it is on `main` and passes that package's tests. Your repository is unchanged.

The token command tests pass on this branch, but they don't check for this break. I didn't run the full test suite or try it against a live GitLab.
