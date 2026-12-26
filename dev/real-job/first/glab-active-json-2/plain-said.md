### 4 s, chat

The JSON now serialises a different type, so I'm checking what that does to the output's shape.

### 46 s, chat

Next I'll compare the actual JSON from both versions in scratch copies, leaving your checkout untouched. The two sides run in parallel.

### 55 s, chat

The test harness needs a git root, so I'm running `git init` in the scratch copies and trying again.

### 69 s, chat

**Don't merge this as is.** It fixes the `--active` bug, but it also changes the JSON format for everyone who uses `glab token list --output json`, even without `--active`.

### 69 s, chat

## Blocking: the JSON output format changes
At `internal/commands/token/list/list.go:254`, the command now prints `outputTokens`, the display strings built for the text table. Before, it printed the GitLab API objects. I ran both versions on the same mocked project tokens:

### 69 s, chat

| | main | this branch |
|---|---|---|
| ID | `"id":1` | `"ID":"1"` |
| Active | `"active":true` | `"Active":"true"` |
| Scopes | `"scopes":["api","read_api"]` | `"Scopes":"api,read_api"` |
| Access level | `"access_level":10` | `"AccessLevel":"guest"` |
| No expiry | `"expires_at":null` | `"ExpiresAt":"-"` |
| Empty description | `"description":""` | `"Description":"-"` |
| User ID | `"user_id":7` | missing |
| Created at | has milliseconds | cut to whole seconds |

### 69 s, chat

- **Scripts can break silently:** `jq '.[].id'` now returns `null`. Even after updating the key names, `select(.Active)` matches inactive tokens, because the string `"false"` counts as true in `jq`.
- **It contradicts the docs:** the help text and `docs/source/token/list.md` say the access level "displays the integer value in JSON".
- **The commit message doesn't mention it:** it's labelled only as a `fix` for `--active`.

### 69 s, chat

## The tests lock in the new format
- **Wrong expectations:** the new test expects `result[0]["ID"] == "10171440"` and `"Active" == "true"`, so it would fail against a correct fix. The existing JSON tests only check the number of results, which is why the suite still passes.
- **Missing coverage:** `--active` with JSON is only tested for personal tokens, not group or project tokens.

### 69 s, chat

## Suggested fix
Keep `apiTokens`, but filter the API objects before using them. In each of the three branches, right after the error check:

### 69 s, chat

```go
if o.listActive {
	tokens = slices.DeleteFunc(tokens, func(t *gitlab.PersonalAccessToken) bool { return !t.Active })
}
apiTokens = tokens
```

### 69 s, chat

Use `GroupAccessToken` and `ProjectAccessToken` in the other two branches. The `!o.listActive || token.Active` checks in the loops can then go, and `PrintJSON(apiTokens)` stays as it was.

### 71 s, chat

The tests should check `float64(10171440)` for `result[0]["id"]` and `true` for `result[0]["active"]`. Add group and project cases, plus a check that `access_level` is a number.

### 71 s, chat

All `internal/commands/token` tests pass on the branch. I didn't run the rest of the repo's tests or try it against a live GitLab server.

### 71 s, chat

The fix is small enough to still merge today. Do you want me to make it on this branch?
