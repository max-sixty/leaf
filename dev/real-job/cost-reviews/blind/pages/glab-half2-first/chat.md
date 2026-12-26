[YOU]
Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
The filter fix works by printing a different struct, which looks like it changes the JSON shape for everyone. I'll put the change on a page first, then verify that.

[THE AGENT]
The change is up to read while I test it: <link to the page>

[THE AGENT]
Confirmed, and a corrected approach passes the same comparison. Checking what a typical `jq` consumer sees, then putting the verdict on the page.

[THE AGENT]
I wouldn't merge this yet. The `--active` fix works, but it also changes the JSON format of `glab token list` for everyone, even without the flag. Fields are renamed (`id` becomes `ID`), values become strings, and the user ID is dropped. A script that filters on `.active` would then print nothing, with no error.

The review is here: <link to the page>

**Your decision:** the page asks whether to fix the format first or merge as it is. I recommend fixing it first, which is a small change. If you pick that, I'll make it on this branch with tests and leave it uncommitted.

**What I checked:** I compared the output of `main` and this branch using mocked API responses, not a live GitLab. The token command tests pass, but they don't catch the format change. I didn't run the rest of the test suite, and nothing in your repository has changed.
