[YOU]
Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

[THE AGENT]
I'll read the code behind the diff and Leaf's authoring references.

[THE AGENT]
The diff has one obvious thing to chase: JSON now prints the table's string struct instead of the API objects. I'll put the change on a page first, then test it.

[THE AGENT]
First version of the page: the change itself, with no verdict yet.

[THE AGENT]
Tests finished. The probe only needs its copies to be git repositories, so I'll fix that. I'll also try a schema-preserving fix in a third throwaway copy.

[THE AGENT]
Everything is in, so the page gets its verdict and the decision.

[THE AGENT]
Don't merge this yet. `--active` now filters the JSON correctly, but the branch also changes the JSON format for everyone who uses `glab token list --output json`. For example, `"id": 1` becomes `"ID": "1"`, so existing scripts that read `.id` get `null` with no error.

I tried a small fix in a scratch copy that filters correctly and keeps the current format, so merging today is still realistic. The page has the evidence, the fix, and a question for you: merge as it is, fix it first (my pick), or send it back to Kai:

<link to the page>

The token tests, lint, vet and build all pass on the branch, but the tests don't catch the format change. I didn't run the full test suite or try it against a real GitLab server. Your repository is unchanged.
