[YOU]
Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
I'll read Leaf's authoring references and the code around the change together.

[THE AGENT]
The test run finished clean. My probe failed only because the scratch copies aren't git repositories. I'll fix that, and also try a smaller fix that keeps the current JSON format.

[THE AGENT]
Everything is confirmed, including a working smaller fix. I'll check how a real `jq` script behaves against each output, then write the page.

[THE AGENT]
I'd hold this merge. The branch does fix `--active`, but it also changes the JSON from `glab token list` for everyone, including people who never use that flag. Fields are renamed, numbers and booleans become strings, and `user_id` disappears, so existing scripts can quietly return nothing.

The review is ready: <link to the page>

It asks you one thing: leave `main` alone, merge as is, or take a smaller fix that filters the tokens and keeps the format. I recommend the smaller fix, which worked in a scratch copy. If you pick it, I'll make the change here with tests and leave it uncommitted for you to check before you merge today.

The token command tests pass on the branch, but they don't check the JSON format. I compared outputs using mocked GitLab responses, not a real server, and didn't run the rest of the repository's tests. Nothing in your repository has changed.
