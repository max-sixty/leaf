### 4 s, chat

The test asserts `"ID"` and `"true"` as strings, which suggests the JSON schema changed. I'll check that next.

### 49 s, chat

The test harness just needs a git root, so this failure comes from my scratch copies and not the branch.

### 58 s, chat

**Don't merge this as it stands.** It fixes the `--active` bug, but it also changes the JSON format of `glab token list --output json` for everyone, even without `--active`. The fix is small, so you could still merge today.

### 58 s, chat

### Blocking: the JSON format changes
At `internal/commands/token/list/list.go:254`, the branch now prints the structs built for the text table instead of the API objects. I ran the same project tokens through main and this branch:

### 58 s, chat

| Field | main | this branch |
|---|---|---|
| ID | `"id": 1` | `"ID": "1"` |
| Active / revoked | `"active": true` | `"Active": "true"` |
| Scopes | `"scopes": ["api","read_api"]` | `"Scopes": "api,read_api"` |
| Access level | `"access_level": 10` | `"AccessLevel": "guest"` |
| No expiry | `"expires_at": null` | `"ExpiresAt": "-"` |
| Empty description | `""` | `"-"` |
| User ID | `"user_id": 7` | missing |
| Created at | includes milliseconds | whole seconds only |

### 58 s, chat

- **Scripts can break silently:** `jq '.[].id'` now returns `null`. `select(.Active)` matches every token, because the string `"false"` is truthy in jq.
- **It contradicts the docs:** the command's help says access level "displays the integer value in JSON".
- **The commit message doesn't mention it:** it only describes the filtering fix.

### 58 s, chat

### The tests don't catch it
- **New test:** it asserts `result[0]["ID"] == "10171440"` and `result[0]["Active"] == "true"`, which locks in the new format (`list_test.go:346-347`).
- **Existing JSON tests:** they only check that the output parses and has the right number of items, so they still pass. All the token package tests pass on this branch.
- **Coverage gap:** `--active` with JSON is only tested for personal tokens, not group or project tokens.

### 60 s, chat

### Suggested fix
Keep `apiTokens`, and filter the API tokens before using them for either output. Do this in all three branches of the switch, with the matching token type:

### 60 s, chat

```go
if o.listActive {
    tokens = slices.DeleteFunc(tokens, func(t *gitlab.PersonalAccessToken) bool { return !t.Active })
}
apiTokens = tokens
```

### 60 s, chat

Then go back to `PrintJSON(apiTokens)` and drop the `if !o.listActive || token.Active` checks in the loops. Change the new test to expect `float64(10171440)` for `"id"` and `true` for `"active"`.

### 60 s, chat

I tried this in a scratch copy with project tokens. `--active` filtered correctly and the JSON format matched main. The only failures in the `list` package were the two assertions that need changing.

### 60 s, chat

If the new format is intentional, it should be its own change, labelled as breaking, with the help text updated.

### 60 s, chat

I haven't changed anything in your checkout. Do you want me to apply the fix and update the tests on this branch?
