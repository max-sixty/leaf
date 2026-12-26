[YOU]
Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
The filter works, but the branch also changes what gets serialized. I'll measure that with real before and after output while I set up the page.

[THE AGENT]
The tests are compiling, so I'll put the change up first.

[THE AGENT]
The change is up, no verdict yet: <link to the page>

[THE AGENT]
The findings are confirmed. Next I'll run typical `jq` scripts against both outputs, then put the verdict on the page.

[THE AGENT]
I recommend not merging this yet. `--active` now filters JSON output, but the branch also renames every JSON field and turns every value into text, even without `--active`. Scripts that read `glab token list --output json` would break, mostly without an error.

The review is ready: <link to the page> It asks whether to merge as is, fix the format first or leave the branch alone. The fix is small, and it worked for all three token types when I tried it in a scratch copy. If you pick it, I'll make it on this branch with tests and leave it uncommitted.

The token tests pass on the branch, but the new one expects the renamed fields, so passing tests don't show the break. I used mocked GitLab responses, and didn't run the full test suite or the linter. Nothing in your repository has changed.
