[YOU]
Decision: I'm merging it, with eaab136f in. Why: --active finally filters the JSON, scripts keep the same fields and types, all three token kinds are tested, and the one failing test fails on main too. I'd not have merged d9ec79fd on its own, so it goes in squashed. I'll do the merge myself.
Write the comment I'd post on the MR, for the author and whoever reads it later: decision, what was wrong with the first version, what the second commit changed, what was and wasn't tested, squash. Short, in my voice, plain markdown I can paste. Don't post, push or merge anything.

[THE AGENT]

```markdown
**Decision: merging, squashed, with eaab136f included.**

`glab token list --active --output json` now returns only active tokens, and the JSON keeps the same fields and types as before.

**What was wrong with the first version (d9ec79fd):** it did filter, but by printing the text table's rows as JSON. That changed the output for everyone, even without `--active`: `id` became `ID`, numbers and booleans became strings, `scopes` became one comma-separated string, and `user_id` was dropped. A script using `jq 'select(.active)'` would have got nothing back, with no error. The new test expected the changed format, so it didn't catch this.

**What eaab136f changed:** it filters the fetched tokens and prints those API objects as JSON again, instead of the table rows.

**Tested**

- New tests compare the complete JSON for user, group and project tokens: without `--active`, with it, and with it when no token is active (`[]`, not `null`).
- `go vet` is clean. The full unit test suite has one failure, `TestAcceptableZipFile`, which also fails on `main`. It's unrelated: it fails when the checkout and the temp folder are both under `/tmp`, and passes with the temp folder elsewhere.

**Not tested**

- Nothing was run against a live GitLab; API responses were mocked or came from a local test server. The integration tests weren't run, because they need a GitLab host and token.

**Why squash:** d9ec79fd on its own breaks the JSON format, so it shouldn't be a separate commit on `main`.
```

When you squash, keep `Closes #8155` in the message. Only the first commit has it, so using just the second commit's message would lose the link to the issue.

I haven't posted, pushed or merged anything. The [page](<link to the page>) now records your decision.
